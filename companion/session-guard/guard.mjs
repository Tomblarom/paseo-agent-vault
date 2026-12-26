import { readFile, mkdir, open, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const sessionPath = "/api/v1/agent-vault/sessions";
const limit = 100;

class GuardError extends Error {}

function int(env, name, fallback, min, max) {
  const value = Number(env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new GuardError(`${name} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

async function setting(env, name, required = true) {
  let value = env[name];
  if (env[name + "_FILE"]) {
    if (value !== undefined) throw new GuardError(`Set only one source for ${name}.`);
    try { value = (await readFile(env[name + "_FILE"], "utf8")).trim(); }
    catch { throw new GuardError(`Cannot read ${name}_FILE.`); }
  }
  if (required && !value) throw new GuardError(`Set ${name} or ${name}_FILE.`);
  return value;
}

async function endpoint(env, name, originOnly) {
  const value = await setting(env, name);
  try {
    const url = new URL(value);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    const allowed = url.protocol === "https:" ||
      (url.protocol === "http:" && (loopback || env.ALLOW_INSECURE_HTTP === "true"));
    if (!allowed || url.username || url.password || url.hash ||
      (originOnly && (url.pathname !== "/" || url.search))) throw new Error();
    return originOnly ? url.origin : url.href;
  } catch {
    throw new GuardError(`Set ${name} to a valid HTTPS ${originOnly ? "origin" : "URL"}.`);
  }
}

export async function configuration(env) {
  const identityId = await setting(env, "WATCHED_IDENTITY_ID");
  const projectId = await setting(env, "VAULT_PROJECT_ID");
  if (!uuid.test(projectId) || !uuid.test(identityId)) {
    throw new GuardError("Set VAULT_PROJECT_ID and WATCHED_IDENTITY_ID to UUIDs.");
  }
  return {
    projectId: projectId.toLowerCase(), identityId: identityId.toLowerCase(),
    vault: await endpoint(env, "VAULT_URL", true),
    webhook: await endpoint(env, "WEBHOOK_URL", false),
    clientId: await setting(env, "VAULT_CLIENT_ID"),
    clientSecret: await setting(env, "VAULT_CLIENT_SECRET"),
    webhookBearer: await setting(env, "WEBHOOK_BEARER", false),
    topic: await setting(env, "WEBHOOK_TOPIC", false),
    maxMs: int(env, "MAX_LIFETIME_SECONDS", 28800, 60, 31536000) * 1000,
    pollMs: int(env, "POLL_SECONDS", 30, 5, 3600) * 1000,
    heartbeatMs: int(env, "HEARTBEAT_SECONDS", 3600, 5, 86400) * 1000,
    stateDirectory: env.STATE_DIRECTORY ?? "/state",
  };
}

async function request(fetcher, destination, operation, init = {}, hasJson = true) {
  let reply;
  try {
    reply = await fetcher(destination, { ...init, redirect: "error", signal: AbortSignal.timeout(10000) });
  } catch {
    throw new GuardError(`${operation} could not reach its server.`);
  }
  if (!reply.ok) {
    await reply.body?.cancel().catch(() => undefined);
    throw new GuardError(`${operation} was refused (HTTP ${reply.status}).`);
  }
  if (!hasJson) {
    await reply.body?.cancel().catch(() => undefined);
    return;
  }
  try { return await reply.json(); }
  catch { throw new GuardError(`${operation} returned invalid JSON.`); }
}

export function connections(config, fetcher = fetch) {
  function post(body, bearer) {
    return {
      method: "POST",
      headers: {
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    };
  }
  let access;
  return {
    async login() {
      if (access && Date.now() < access.until) return access.token;
      const result = await request(fetcher, config.vault + "/api/v1/auth/universal-auth/login", "Vault login",
        post({ clientId: config.clientId, clientSecret: config.clientSecret }));
      if (typeof result.accessToken !== "string" || !result.accessToken) {
        throw new GuardError("Vault login did not return an access token.");
      }
      access = { token: result.accessToken, until: Date.now() + Math.max(0, Number(result.expiresIn) - 15) * 1000 };
      return access.token;
    },
    async list(token, offset) {
      const query = new URLSearchParams({ projectId: config.projectId, scope: "all", limit: String(limit), offset: String(offset) });
      return request(fetcher, config.vault + sessionPath + "?" + query, "Session listing",
        { headers: { authorization: `Bearer ${token}` } });
    },
    async revoke(token, id) {
      await request(fetcher, `${config.vault}${sessionPath}/${id}/revoke`, "Session revocation", post(undefined, token), false);
    },
    async notify(event) {
      await request(fetcher, config.webhook, "Webhook delivery", post({
        ...event, message: event.text, ...(config.topic ? { topic: config.topic } : {}),
      }, config.webhookBearer), false);
    },
    forgetLogin() { access = undefined; },
  };
}

async function sessionSnapshot(list, token, identityId) {
  const matching = new Map();
  for (let offset = 0, pageCount = 0; pageCount < 1000; pageCount++) {
    const page = await list(token, offset);
    if (!Array.isArray(page.sessions) || page.sessions.length > limit ||
        !Number.isSafeInteger(page.totalCount) || page.totalCount < 0) {
      throw new GuardError("Vault returned an invalid session list.");
    }
    for (const row of page.sessions) {
      if (row.actor?.type !== "machineIdentity" || row.actor.id !== identityId) continue;
      const created = Date.parse(row.createdAt);
      const expires = row.expiresAt === null ? null : Date.parse(row.expiresAt);
      if (!uuid.test(row.id) || !Number.isFinite(created) ||
        (expires !== null && (!Number.isFinite(expires) || expires < created))) {
        throw new GuardError("Vault returned an invalid watched session.");
      }
      matching.set(row.id, { id: row.id, created, expires, active: row.status === "active" });
    }
    offset += page.sessions.length;
    if (offset >= page.totalCount) return matching.values();
    if (!page.sessions.length) break;
  }
  throw new GuardError("Vault session listing did not finish. Use a smaller dedicated project.");
}

export async function poll(config, api, recorded) {
  const token = await api.login();
  const sessions = await sessionSnapshot(api.list, token, config.identityId);
  let failed;
  for (const row of sessions) {
    const violation = row.expires === null || row.expires - row.created > config.maxMs;
    try {
      if (violation && row.active) await api.revoke(token, row.id);
      if (recorded.has(row.id)) continue;
      const text = violation
        ? row.active ? "Agent Vault session exceeded the allowed lifetime and was revoked."
          : "A closed Agent Vault session exceeded the allowed lifetime."
        : "New Agent Vault session.";
      await api.notify({
        event: "session", text, sessionId: row.id, createdAt: new Date(row.created).toISOString(),
        expiresAt: row.expires === null ? null : new Date(row.expires).toISOString(),
        exceedsMaximumLifetime: violation,
      });
      await recorded.add(row.id);
    } catch (error) {
      failed ??= error;
    }
  }
  if (failed) throw failed;
}

export async function receiptStore(directory, config) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, "sessions.json");
  const target = [config.vault, config.projectId, config.identityId];
  let ids = new Set();
  try {
    const data = JSON.parse(await readFile(path, "utf8"));
    if (data.version !== 1 || JSON.stringify(data.target) !== JSON.stringify(target) ||
        !Array.isArray(data.ids) || !data.ids.every(id => typeof id === "string" && uuid.test(id))) {
      throw new Error();
    }
    ids = new Set(data.ids);
  } catch (error) {
    if (error.code !== "ENOENT") throw new GuardError("Guard state is unreadable or belongs to a different target.");
  }
  return {
    has: id => ids.has(id),
    async add(id) {
      const temporary = join(directory, `.${basename(path)}.${randomUUID()}`);
      const file = await open(temporary, "wx", 0o600);
      try {
        try {
          await file.writeFile(JSON.stringify({ version: 1, target, ids: [...ids, id] }));
          await file.sync();
        } finally { await file.close(); }
        await rename(temporary, path);
        ids.add(id);
        const dir = await open(directory, "r");
        try { await dir.sync(); } finally { await dir.close(); }
      } finally { await rm(temporary, { force: true }); }
    },
  };
}

async function run() {
  const config = await configuration(process.env);
  const api = connections(config);
  const recorded = await receiptStore(config.stateDirectory, config);
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());
  process.once("SIGTERM", () => stop.abort());
  let lastHeartbeat = -Infinity;
  while (!stop.signal.aborted) {
    try {
      await poll(config, api, recorded);
      if (Date.now() - lastHeartbeat >= config.heartbeatMs) {
        await api.notify({ event: "heartbeat", text: "Agent Vault session guard check completed." });
        lastHeartbeat = Date.now();
      }
    } catch (error) {
      api.forgetLogin();
      console.error(error instanceof GuardError ? error.message : "The session guard could not complete its check.");
    }
    await sleep(config.pollMs, undefined, { signal: stop.signal }).catch(() => undefined);
  }
  api.forgetLogin();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run().catch(error => {
    console.error(error instanceof GuardError ? error.message : "The session guard could not start.");
    process.exitCode = 1;
  });
}
