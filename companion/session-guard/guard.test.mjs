import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configuration, connections, poll, receiptStore } from "./guard.mjs";

const projectId = "45610000-0000-4000-8000-000000000001";
const identityId = "45610000-0000-4000-8000-000000000002";
const otherId = "45610000-0000-4000-8000-000000000003";
const vault = "https://vault.example.com";
const known = number => `45610000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const config = { projectId, identityId, vault, maxMs: 480_000 };

function row(id, length, owner = identityId, status = "active") {
  return {
    id, actor: { type: "machineIdentity", id: owner }, status,
    createdAt: new Date(0).toISOString(),
    expiresAt: length === null ? null : new Date(length).toISOString(),
  };
}

test("decides by actor UUID, pages the list and revokes before delivering", async t => {
  const directory = await mkdtemp(join(tmpdir(), "guard-test."));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const offsets = [], revoked = [], sent = [];
  const rows = [
    row(known(11), null), row(known(12), 480_001), row(known(13), 480_000),
    row(known(14), null, otherId), row(known(15), null, identityId, "revoked"),
  ];
  const api = {
    async login() { return "synthetic-marker"; },
    async list(_token, offset) {
      offsets.push(offset);
      return { sessions: rows.slice(offset, offset + 2), totalCount: rows.length };
    },
    async revoke(_token, id) {
      revoked.push(id);
      rows.find(session => session.id === id).status = "revoked";
    },
    async notify(event) {
      if ([known(11), known(12)].includes(event.sessionId)) assert.ok(revoked.includes(event.sessionId));
      sent.push(event);
    },
  };
  await poll(config, api, await receiptStore(directory, config));
  await poll(config, api, await receiptStore(directory, config));
  assert.deepEqual(offsets, [0, 2, 4, 0, 2, 4]);
  assert.deepEqual(revoked, [known(11), known(12)]);
  assert.deepEqual(sent.map(event => event.sessionId), [known(11), known(12), known(13), known(15)]);
  assert.ok(sent.every(event => !JSON.stringify(event).includes("synthetic-marker")));
  await assert.rejects(receiptStore(directory, { ...config, identityId: otherId }), /different target/);
});

test("retries a failed delivery and still handles other rows", async () => {
  const recorded = new Set(), attempts = [];
  let shouldFail = true;
  const api = {
    async login() { return "synthetic-marker"; },
    async list() { return { sessions: [row(known(11), 200), row(known(12), 200)], totalCount: 2 }; },
    async revoke() { assert.fail("Both sessions are within the limit"); },
    async notify(event) {
      attempts.push(event.sessionId);
      if (shouldFail && event.sessionId === known(11)) throw new Error("unavailable");
    },
  };
  await assert.rejects(poll(config, api, recorded), /unavailable/);
  assert.deepEqual([...recorded], [known(12)]);
  shouldFail = false;
  await poll(config, api, recorded);
  assert.deepEqual(attempts, [known(11), known(12), known(11)]);
});

test("keeps Vault authentication away from the webhook and refuses redirects", async () => {
  const requests = [];
  const fakeFetch = async (target, options) => {
    requests.push({ target, options });
    if (target.endsWith("/login")) return Response.json({ accessToken: "synthetic-marker", expiresIn: 100 });
    if (target.startsWith(vault + "/api/v1/agent-vault/sessions?")) return Response.json({ sessions: [], totalCount: 0 });
    return new Response(null, { status: 204 });
  };
  const api = connections({
    ...config, clientId: "test-client", clientSecret: "synthetic-secret",
    webhook: "https://notify.example.com", webhookBearer: "synthetic-webhook", topic: "sessions",
  }, fakeFetch);
  await api.login();
  await api.login();
  assert.deepEqual(await api.list("synthetic-marker", 0), { sessions: [], totalCount: 0 });
  await api.notify({ event: "heartbeat", text: "Healthy" });
  assert.equal(requests.length, 3);
  assert.ok(requests.every(item => item.options.redirect === "error"));
  assert.equal(requests[1].options.headers.authorization, "Bearer synthetic-marker");
  assert.equal(requests[2].options.headers.authorization, "Bearer synthetic-webhook");
  assert.deepEqual(JSON.parse(requests[2].options.body), {
    event: "heartbeat", text: "Healthy", message: "Healthy", topic: "sessions",
  });
});

test("defaults to seven hours and rejects insecure remote URLs and ambiguous credentials", async () => {
  const env = {
    VAULT_URL: vault, VAULT_PROJECT_ID: projectId, WATCHED_IDENTITY_ID: identityId,
    VAULT_CLIENT_ID: "test-client", VAULT_CLIENT_SECRET: "synthetic-secret",
    WEBHOOK_URL: "https://notify.example.com",
  };
  assert.equal((await configuration(env)).maxMs, 7 * 60 * 60 * 1000);
  await assert.rejects(configuration({ ...env, VAULT_URL: "http://vault.example.com" }), /HTTPS/);
  await assert.rejects(configuration({ ...env, VAULT_CLIENT_SECRET_FILE: "/unused" }), /only one source/);
});

test("revokes all confirmed violations before webhook delivery", async () => {
  const calls = [];
  const first = known(11), last = known(12);
  await assert.rejects(poll(config, {
    async login() { return "synthetic-marker"; },
    async list() { return { sessions: [row(first, null), row(last, 480_001)], totalCount: 2 }; },
    async revoke(_token, id) { calls.push(id); },
    async notify(event) {
      calls.push("notify:" + event.sessionId);
      throw new Error("offline");
    },
  }, new Set()), /offline/);
  assert.deepEqual(calls, [first, last, "notify:" + first, "notify:" + last]);
});

test("enforces confirmed rows during a partial scan and reports failure", async () => {
  const revoked = [];
  const first = known(11);
  await assert.rejects(poll(config, {
    async login() { return "synthetic-marker"; },
    async list(_token, offset) {
      if (offset > 0) throw new Error("page unavailable");
      return { sessions: [row(first, null), row(known(12), null, otherId)], totalCount: 3 };
    },
    async revoke(_token, id) { revoked.push(id); },
    async notify() { assert.fail("This session already has a receipt"); },
  }, new Set([first])), /page unavailable/);
  assert.deepEqual(revoked, [first]);
});

test("the running guard revokes and delivers before its success heartbeat", { timeout: 5000 }, async () => {
  const { spawn } = await import("node:child_process");
  const { once } = await import("node:events");
  const { createServer } = await import("node:http");
  const { fileURLToPath } = await import("node:url");
  const directory = await mkdtemp(join(tmpdir(), "guard-process-test."));
  const calls = [];
  let exit;
  let child;
  let done;
  let timeout;
  const heartbeat = new Promise((resolve, reject) => {
    done = resolve;
    timeout = setTimeout(() => reject(new Error("Guard did not send a heartbeat")), 3000);
  });
  const sessionId = known(21);
  const server = createServer(async (req, res) => {
    if (req.url === "/api/v1/auth/universal-auth/login") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ accessToken: "synthetic-marker", expiresIn: 100 }));
    } else if (req.url.startsWith("/api/v1/agent-vault/sessions?")) {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ sessions: [row(sessionId, null)], totalCount: 1 }));
    } else if (req.url === `/api/v1/agent-vault/sessions/${sessionId}/revoke`) {
      calls.push("revoke");
      res.writeHead(204).end();
    } else if (req.url === "/webhook") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { event } = JSON.parse(body);
      calls.push(event);
      res.writeHead(204).end();
      if (event === "heartbeat") done();
    } else {
      res.writeHead(404).end();
    }
  });
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    child = spawn(process.execPath, [fileURLToPath(new URL("./guard.mjs", import.meta.url))], {
      env: {
        VAULT_URL: origin, VAULT_PROJECT_ID: projectId, WATCHED_IDENTITY_ID: identityId,
        VAULT_CLIENT_ID: "test-client", VAULT_CLIENT_SECRET: "synthetic-secret",
        WEBHOOK_URL: origin + "/webhook", STATE_DIRECTORY: directory,
      },
      stdio: "ignore",
    });
    exit = once(child, "exit");
    await Promise.race([heartbeat, exit.then(() => assert.fail("Guard exited before heartbeat"))]);
    assert.deepEqual(calls, ["revoke", "session", "heartbeat"]);
  } finally {
    clearTimeout(timeout);
    child?.kill();
    await exit;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
