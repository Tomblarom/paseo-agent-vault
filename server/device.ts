import { randomUUID, X509Certificate } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { PluginSettingsState } from "@getpaseo/plugin/server";
import { fetch } from "undici";
import { z } from "zod";
import { bundleName, minute, settings, type DeviceView, type LockView, type VaultSettings } from "../shared/contracts";
import type { Leases } from "./leases";
import {
  bindEndpoints, boundedJson, directAgent, parsePaste, pinPlainHttp, publicOrigin, redact, selfRevoke, VaultError,
  type Endpoints,
} from "./network";

const grant = "urn:ietf:params:oauth:grant-type:device_code";
const cap = 300;
const requestTimeoutMs = 12_000;
const identityLogin = "/api/v1/auth/oidc-auth/login";
const createSession = "/api/v1/agent-vault/sessions";
const revokeIdentity = "/api/v1/auth/token/revoke";
const pinsSchema = z.strictObject({
  issuer: z.string().max(512).default(""),
  clientId: z.string().max(255).default(""),
  vaultProjectId: z.union([z.uuid(), z.literal("")]).default(""),
  vaultIdentityId: z.union([z.uuid(), z.literal("")]).default(""),
  defaultBundle: z.union([bundleName, z.literal("")]).default(""),
  allowedBundles: z.array(bundleName).max(40).default([]),
  vaultUrl: z.string().max(512),
  proxyAddress: z.string().max(512),
  caFingerprint: z.string().max(128).default(""),
  allowPublicPlainHttp: z.boolean().default(false),
  approvalMinutes: z.number().int().min(1).max(52_596_000),
  graceMinutes: z.number().int().min(0).max(52_596_000),
  endpointOrigins: z.array(z.string().max(512)).max(8).default([]),
});
type Pins = z.output<typeof pinsSchema>;
type Config = PluginSettingsState<typeof settings.schema>;

function secureUrl(raw: string): URL {
  try {
    const url = new URL(raw);
    const loopback = /^(127(?:\.\d{1,3}){3}|localhost|\[::1\])$/.test(url.hostname);
    if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
        url.username || url.password || url.hash) throw new Error();
    return url;
  } catch {
    throw new VaultError("Use a valid HTTPS address for passkey approval.");
  }
}

function normalized(values: Pick<VaultSettings, keyof Omit<Pins, "endpointOrigins">>) {
  return {
    issuer: values.issuer.trim(),
    clientId: values.clientId.trim(),
    vaultProjectId: values.vaultProjectId.toLowerCase(),
    vaultIdentityId: values.vaultIdentityId.toLowerCase(),
    defaultBundle: values.defaultBundle,
    allowedBundles: [...new Set(values.allowedBundles)].sort(),
    vaultUrl: publicOrigin(values.vaultUrl),
    proxyAddress: publicOrigin(values.proxyAddress, true),
    caFingerprint: values.caFingerprint.toLowerCase().replace(/^sha256:/, "").replace(/:/g, "").trim(),
    allowPublicPlainHttp: values.allowPublicPlainHttp,
    approvalMinutes: values.approvalMinutes,
    graceMinutes: values.graceMinutes,
  };
}

function enabled(values: VaultSettings) {
  return Boolean(values.issuer || values.clientId || values.vaultProjectId || values.vaultIdentityId ||
    values.defaultBundle || values.allowedBundles.length);
}

function pinsFor(values: VaultSettings): Pins {
  const pins = normalized(values);
  if (!pins.vaultUrl) throw new VaultError("Enter a valid Vault URL and save it first.");
  if (!pins.proxyAddress) throw new VaultError("Enter a valid proxy address and save it first.");
  if (pins.caFingerprint && !/^[a-f0-9]{64}$/.test(pins.caFingerprint)) throw new VaultError("Enter a SHA-256 CA fingerprint.");
  if (enabled(values)) {
    if (!pins.issuer || !pins.clientId || !pins.vaultIdentityId || !pins.vaultProjectId || !pins.defaultBundle) {
      throw new VaultError("Complete the passkey settings or clear them to use only session tokens.");
    }
    if (secureUrl(pins.issuer).search) throw new VaultError("The OIDC issuer cannot contain a query.");
    secureUrl(pins.vaultUrl);
  }
  return { ...pins, vaultUrl: pins.vaultUrl, proxyAddress: pins.proxyAddress, endpointOrigins: [] };
}

type Discovery = { device: string; token: string; jwks: string; origins: Set<string> };
const linked = (raw: string, origins: Set<string>) => {
  const url = secureUrl(raw);
  if (!origins.has(url.origin)) throw new VaultError("The provider returned an address outside the trusted origins.");
  return url.href;
};

async function exchange(
  url: string,
  label: string,
  init: { body?: URLSearchParams | string; authorization?: string; address?: string; signal?: AbortSignal } = {},
  parse = true,
) {
  const dispatcher = directAgent(init.address);
  try {
    const timeout = AbortSignal.timeout(requestTimeoutMs);
    const reply = await fetch(url, {
      method: init.body === undefined ? "GET" : "POST",
      body: init.body, dispatcher, signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      redirect: "error", headers: {
        ...(typeof init.body === "string" ? { "content-type": "application/json" } : {}),
        ...(init.authorization ? { authorization: `Bearer ${init.authorization}` } : {}),
      },
    });
    if (!parse) {
      await reply.body?.cancel().catch(() => undefined);
      return { status: reply.status, ok: reply.ok, data: undefined };
    }
    const data = await boundedJson(reply).catch(() => null);
    return { status: reply.status, ok: reply.ok, data };
  } catch {
    if (init.signal?.aborted) throw init.signal.reason;
    throw new VaultError(`${label} is unreachable. Check its address and certificate.`);
  } finally { await dispatcher.destroy(); }
}

async function discovery(pins: Pins, signal?: AbortSignal): Promise<Discovery> {
  const issuer = secureUrl(pins.issuer);
  if (issuer.search) throw new VaultError("The OIDC issuer cannot contain a query.");
  const origins = new Set([issuer.origin, ...pins.endpointOrigins.map(value => {
    const url = secureUrl(value);
    if (url.pathname !== "/" || url.search) throw new VaultError("Enter trusted origins without a path or query.");
    return url.origin;
  })]);
  const result = await exchange(pins.issuer.replace(/\/$/, "") + "/.well-known/openid-configuration",
    "OIDC discovery", { signal });
  const doc = z.object({
    issuer: z.string(),
    device_authorization_endpoint: z.string().optional(),
    token_endpoint: z.string(),
    jwks_uri: z.string(),
  }).safeParse(result.data);
  if (!result.ok || !doc.success) throw new VaultError("The issuer did not return valid OpenID Connect settings.");
  if (doc.data.issuer !== pins.issuer) throw new VaultError("Use the exact issuer shown in the provider's OpenID Connect settings.");
  if (!doc.data.device_authorization_endpoint) throw new VaultError("The provider did not publish a device approval endpoint.");
  return {
    origins, device: linked(doc.data.device_authorization_endpoint, origins),
    token: linked(doc.data.token_endpoint, origins), jwks: linked(doc.data.jwks_uri, origins),
  };
}

const remoteDevice = z.object({
  device_code: z.string().min(1).max(4096),
  user_code: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 -]{1,63}$/),
  verification_uri: z.string().max(2048),
  verification_uri_complete: z.string().max(2048).optional(),
  interval: z.number().int().positive().max(300).default(5),
  expires_in: z.number().int().positive().max(86400),
});

function checkJwt(token: string, pins: Pins) {
  const segments = token.split(".");
  if (segments.length !== 3 || !segments.every(value => /^[A-Za-z0-9_-]+$/.test(value))) {
    throw new VaultError("The provider did not issue a signed ID token.");
  }
  let payload: unknown;
  try { payload = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8")); }
  catch { throw new VaultError("The provider did not issue a valid ID token."); }
  const claims = z.object({
    iss: z.string(), aud: z.union([z.string(), z.array(z.string())]),
    sub: z.string().min(1), iat: z.number().int(), exp: z.number().int(),
  }).safeParse(payload);
  const now = Math.floor(Date.now() / 1000);
  if (!claims.success || claims.data.iss !== pins.issuer || ![claims.data.aud].flat().includes(pins.clientId) ||
      claims.data.iat > now + 5 || claims.data.exp <= now ||
      claims.data.exp - claims.data.iat > cap || claims.data.exp <= claims.data.iat) {
    throw new VaultError("Set the provider to issue an ID token for this client with a lifetime of at most 5 minutes.");
  }
}

const empty = (status: DeviceView["status"], message: string | null = null): DeviceView => ({
  status, bundle: null, requestId: null, approvalMinutes: null, reason: null, expiresAt: null, code: null,
  verificationUrl: null, codePrefilled: false, message, choices: [],
});

type Pending = {
  id: string;
  revision: string;
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
  view: DeviceView;
};

function safeText(value: string) {
  return redact(value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[redacted]")).trim().slice(0, 180);
}

export class DeviceApprovals {
  private config?: Config;
  private requests = new Map<string, Pending>();
  private outcomes = new Map<string, DeviceView>();
  private polls = new Set<Promise<void>>();
  private closed = false;

  constructor(private readonly leases: Leases) {}

  update(config: Config) {
    if (this.config?.status === "ready" && (config.status !== "ready" || config.revision !== this.config.revision)) {
      for (const id of this.requests.keys()) this.cancel(id);
    }
    this.config = config;
  }

  private async trusted(values: VaultSettings) {
    const raw = await this.leases.approvalPins().catch(() => {
      throw new VaultError("The daemon's approval.json could not be read. Check its owner and permissions.");
    });
    if (raw === undefined) throw new VaultError("Open Agent Vault settings and select Lock these settings before approving.");
    const parsed = pinsSchema.safeParse(raw);
    if (!parsed.success) throw new VaultError("The daemon's approval.json is invalid. Check the setup example.");
    if (JSON.stringify(normalized(values)) !== JSON.stringify(normalized(parsed.data))) {
      throw new VaultError("Saved settings do not match the host's approval.json. Ask the administrator to check both.");
    }
    if (enabled(values)) secureUrl(parsed.data.vaultUrl);
    return parsed.data;
  }

  async lockStatus(): Promise<LockView> {
    const config = this.config;
    if (config?.status !== "ready") return { status: "setup", revision: null };
    try {
      const raw = await this.leases.approvalPins();
      if (raw !== undefined) {
        const fixed = pinsSchema.safeParse(raw);
        if (!fixed.success) return { status: "unavailable", revision: null };
        return { status: JSON.stringify(normalized(config.values)) === JSON.stringify(normalized(fixed.data))
          ? "locked" : "mismatch", revision: null };
      }
    } catch { return { status: "unavailable", revision: null }; }
    try {
      pinsFor(config.values);
      return { status: "unlocked", revision: config.revision };
    } catch (error) {
      return { status: "setup", revision: null, message: error instanceof VaultError ? error.message : undefined };
    }
  }

  async lock(revision: string): Promise<LockView> {
    const config = this.config;
    const current = await this.lockStatus();
    if (current.status !== "unlocked") return current;
    if (config?.status !== "ready" || config.revision !== revision || this.config !== config) {
      return { ...current, message: "Settings changed. Review the saved values before locking." };
    }
    try {
      await this.leases.createApprovalPins(pinsFor(config.values));
      return await this.lockStatus();
    } catch { return { status: "unavailable", revision: null }; }
  }

  async pasteSite(): Promise<Endpoints> {
    const config = this.config;
    if (config?.status !== "ready") throw new VaultError("Save the Vault and proxy addresses first.");
    await this.trusted(config.values);
    return bindEndpoints(config.values);
  }

  view(workspaceId: string): DeviceView {
    const pending = this.requests.get(workspaceId);
    if (pending) return pending.view;
    const values = this.config?.status === "ready" ? this.config.values : undefined;
    if (!values || !enabled(values)) return empty("disabled");
    return {
      ...(this.outcomes.get(workspaceId) ?? empty("idle")),
      choices: [...new Set([values.defaultBundle, ...values.allowedBundles])].filter(name => name.length > 0),
    };
  }

  private finish(workspaceId: string, pending: Pending, outcome: DeviceView) {
    if (this.requests.get(workspaceId) !== pending) return;
    clearTimeout(pending.timer);
    pending.controller.abort(new VaultError("The passkey request ended."));
    this.requests.delete(workspaceId);
    this.outcomes.set(workspaceId, outcome);
    if (this.outcomes.size > 200) this.outcomes.delete(this.outcomes.keys().next().value!);
  }

  cancel(workspaceId: string): DeviceView {
    const pending = this.requests.get(workspaceId);
    if (pending) this.finish(workspaceId, pending, empty("idle"));
    else this.outcomes.delete(workspaceId);
    return this.view(workspaceId);
  }

  async close() {
    this.closed = true;
    for (const id of this.requests.keys()) this.cancel(id);
    this.outcomes.clear();
    await Promise.allSettled(this.polls);
  }

  async start(workspaceId: string, workspaceName: string, bundle?: string, reason?: string, notify = false, ifIdle = false): Promise<DeviceView> {
    const config = this.config;
    if (this.closed || config?.status !== "ready" || !enabled(config.values)) return empty("disabled");
    if (ifIdle && (this.view(workspaceId).status !== "idle" || this.leases.view(workspaceId).phase !== "unapproved")) return this.view(workspaceId);
    if (this.requests.has(workspaceId)) return { ...this.view(workspaceId), message: "An approval request is already open for this workspace." };
    if (this.leases.approvalInProgress(workspaceId)) return empty("blocked", "A session token is already being checked for this workspace.");
    if (this.requests.size >= 100) return empty("blocked", "Too many approval requests are open.");
    const checkedBundle = bundle ?? config.values.defaultBundle;
    if ((!config.values.allowedBundles.includes(checkedBundle) && checkedBundle !== config.values.defaultBundle) ||
        !bundleName.safeParse(checkedBundle).success) return empty("blocked", "That access bundle is not allowed in Agent Vault.");
    const controller = new AbortController();
    const expiresAt = Date.now() + cap * 1000;
    const id = randomUUID();
    const pending: Pending = {
      id, revision: config.revision, controller,
      timer: setTimeout(() => this.finish(workspaceId, pending, empty("error", "The passkey request expired. Start a new approval.")), cap * 1000),
      view: { ...empty("starting"), requestId: id, bundle: checkedBundle, approvalMinutes: config.values.approvalMinutes,
        reason: reason ? safeText(reason) || null : null, expiresAt },
    };
    this.requests.set(workspaceId, pending);
    this.outcomes.delete(workspaceId);
    const signal = controller.signal;
    try {
      const pins = await this.trusted(config.values);
      if (!pins.issuer || !pins.clientId || !pins.vaultProjectId || !pins.vaultIdentityId || !pins.defaultBundle) {
        throw new VaultError("Set the issuer, client ID, Vault project and identity IDs, and a default bundle in Passkey settings.");
      }
      const metadata = await discovery(pins, signal);
      const site = await bindEndpoints({ ...config.values, allowPublicPlainHttp: false });
      const result = await exchange(metadata.device, "Device approval", {
        body: new URLSearchParams({ client_id: pins.clientId, scope: "openid" }), signal,
      });
      const response = remoteDevice.safeParse(result.data);
      if (!result.ok || !response.success) {
        throw new VaultError("The provider could not start a device approval. Check the client ID and device grant settings.");
      }
      const flow = response.data;
      const verificationUrl = linked(flow.verification_uri_complete ?? flow.verification_uri, metadata.origins);
      if (verificationUrl.includes(flow.device_code) || decodeURIComponent(verificationUrl).includes(flow.device_code)) {
        throw new VaultError("The provider returned an unsafe approval link.");
      }
      signal.throwIfAborted();
      clearTimeout(pending.timer);
      const deadline = Math.min(expiresAt, Date.now() + flow.expires_in * 1000);
      pending.timer = setTimeout(() => this.finish(workspaceId, pending, empty("error", "The passkey request expired. Start a new approval.")),
        Math.max(0, deadline - Date.now()));
      pending.view = { ...pending.view, status: "ready", verificationUrl, code: flow.user_code,
        codePrefilled: Boolean(flow.verification_uri_complete), expiresAt: deadline };
      if (notify) void this.leases.requestDevice(workspaceId, safeText(workspaceName), checkedBundle,
        config.values.approvalMinutes, pending.id).catch(() => undefined);
      const task = this.poll(workspaceId, pending, pins, site, metadata, flow, checkedBundle, deadline).catch(error => {
        if (!signal.aborted) this.finish(workspaceId, pending, empty("error", error instanceof VaultError
          ? error.message : "The passkey request could not be completed."));
      }).finally(() => this.polls.delete(task));
      this.polls.add(task);
    } catch (error) {
      if (!signal.aborted) this.finish(workspaceId, pending, empty("error", error instanceof VaultError
        ? error.message : "The passkey request could not start."));
    }
    return this.view(workspaceId);
  }

  private async poll(workspaceId: string, pending: Pending, pins: Pins, site: Endpoints, metadata: Discovery,
    flow: z.output<typeof remoteDevice>, bundle: string, deadline: number) {
    const signal = pending.controller.signal;
    let intervalMs = flow.interval * 1000;
    while (Date.now() + intervalMs < deadline) {
      await sleep(intervalMs, undefined, { signal });
      if (Date.now() >= deadline) break;
      let response;
      try {
        response = await exchange(metadata.token, "Device approval", {
          body: new URLSearchParams({ client_id: pins.clientId, grant_type: grant, device_code: flow.device_code }),
          signal,
        });
      } catch (error) {
        if (signal.aborted) throw error;
        intervalMs *= 2;
        continue;
      }
      const error = z.object({ error: z.string().max(80) }).safeParse(response.data);
      if (error.success && error.data.error === "authorization_pending") continue;
      if (response.status === 429 || (error.success && error.data.error === "slow_down")) {
        intervalMs += 5_000;
        continue;
      }
      if (!response.ok) {
        throw new VaultError(error.success && error.data.error === "access_denied"
          ? "Approval was denied at the provider."
          : error.success && error.data.error === "expired_token" ? "The passkey request expired. Start a new approval."
          : "The provider could not finish this request. Check the device approval settings.");
      }
      const tokens = z.object({ id_token: z.string().min(1).max(32_768), refresh_token: z.never().optional() })
        .safeParse(response.data);
      if (!tokens.success) throw new VaultError("The provider must return an ID token and no refresh token. Request only openid.");
      checkJwt(tokens.data.id_token, pins);
      signal.throwIfAborted();
      if (Date.now() >= deadline) break;
      pending.view = { ...pending.view, status: "checking", code: null, verificationUrl: null };
      let issued: string | undefined;
      try {
        issued = await mintSession(site, pins, bundle, tokens.data.id_token, signal);
        const result = await this.leases.approve(workspaceId, pending.revision, issued, { site, bundle, signal });
        if (!result.ok) throw new VaultError(result.message);
        issued = undefined;
      } finally {
        if (issued) await selfRevoke(site, issued).catch(() => undefined);
      }
      this.finish(workspaceId, pending, empty("complete"));
      return;
    }
  }

  async test() {
    const config = this.config;
    if (config?.status !== "ready") return [{ step: "Settings", ok: false, message: "Save the Vault and proxy addresses first." }];
    const results: { step: string; ok: boolean; message: string; checked?: boolean }[] = [];
    const check = async <T>(step: string, work: () => Promise<T>, success: string) => {
      try {
        const value = await work();
        results.push({ step, ok: true, message: success });
        return value;
      } catch (error) {
        results.push({ step, ok: false, message: error instanceof VaultError ? error.message : "The check did not complete." });
      }
    };
    const trust = await this.lockStatus();
    if (trust.status === "mismatch" || trust.status === "unavailable") {
      await check("Host lock", () => this.trusted(config.values), "Settings match the host lock.");
      return results;
    }
    const pins = await check("Address format", async () => trust.status === "locked"
      ? this.trusted(config.values) : pinsFor(config.values), "The saved settings have a valid format.");
    if (!pins) return results;
    if (trust.status === "unlocked") results.push({ step: "Host lock", ok: true, checked: false,
      message: "The settings are unlocked. These checks do not send credentials." });
    if (enabled(config.values)) {
      const metadata = await check("OpenID issuer", () => discovery(pins), "The issuer publishes device approval and token endpoints.");
      if (metadata) await check("Provider signing keys", async () => {
        const reply = await exchange(metadata.jwks, "Provider signing keys");
        if (!reply.ok || !z.object({ keys: z.array(z.unknown()).min(1) }).safeParse(reply.data).success) {
          throw new VaultError("The provider has no usable signing keys. Set an asymmetric signing key for the public client.");
        }
      }, "The provider publishes signing keys. Vault verifies the ID token during approval.");
    }
    await Promise.all([
      check("Vault URL", async () => {
        const address = await pinPlainHttp(pins.vaultUrl, pins.allowPublicPlainHttp);
        const reply = await exchange(pins.vaultUrl + createSession, "Vault URL", { address }, false);
        if (![200, 400, 401, 403, 422].includes(reply.status)) {
          throw new VaultError("The Agent Vault session API did not answer at the saved Vault URL.");
        }
      }, "The Agent Vault session API answered."),
      check("Proxy address", async () => {
        const address = await pinPlainHttp(pins.proxyAddress, pins.allowPublicPlainHttp);
        const reply = await exchange(pins.proxyAddress + "/_agent-vault/ca", "Proxy address", { address });
        const certificate = z.object({ certificate: z.string().min(1) }).safeParse(reply.data);
        if (!reply.ok || !certificate.success) {
          throw new VaultError("The proxy did not return a certificate. Check that the Agent Vault proxy is running.");
        }
        let fingerprint: string;
        try { fingerprint = new X509Certificate(certificate.data.certificate).fingerprint256.toLowerCase().replace(/:/g, ""); }
        catch { throw new VaultError("The proxy certificate is invalid. Check the proxy address."); }
        if (pins.caFingerprint && pins.caFingerprint !== fingerprint) {
          throw new VaultError("The proxy certificate differs from the saved fingerprint. Check the proxy and its fingerprint in Vault.");
        }
      }, "The proxy returned a certificate. It will be verified during approval."),
    ]);
    if (pins && enabled(config.values)) results.push({ step: "Identity and bundle", ok: true, checked: false,
      message: "Approval will verify the identity and bundle after you confirm your passkey." });
    return results;
  }
}

async function mintSession(site: Endpoints, pins: Pins, bundle: string, jwt: string, signal: AbortSignal) {
  const login = await exchange(site.vault + identityLogin, "Vault identity login", {
    address: site.vaultAddress, signal, body: JSON.stringify({ identityId: pins.vaultIdentityId, jwt }),
  });
  const credentials = z.object({ accessToken: z.string().min(1).max(32768), expiresIn: z.number(),
    accessTokenMaxTTL: z.number() }).safeParse(login.data);
  if (!login.ok || !credentials.success) {
    throw new VaultError("Vault refused the identity login. Check its issuer, audience, subject and access-token settings.");
  }
  const { accessToken, expiresIn, accessTokenMaxTTL } = credentials.data;
  try {
    if (expiresIn <= 0 || accessTokenMaxTTL <= 0 || expiresIn > cap || accessTokenMaxTTL > cap) {
      throw new VaultError("Set both Vault identity token lifetimes to at most 5 minutes.");
    }
    signal.throwIfAborted();
    const ttl = (pins.approvalMinutes + pins.graceMinutes) * minute;
    if (ttl > 100 * 365 * 24 * 60 * minute) throw new VaultError("The approval duration is too long for Vault.");
    // Once sent, read the mint result even if the request was canceled, so the caller can revoke the new session.
    const response = await exchange(site.vault + createSession, "Vault session creation", {
      address: site.vaultAddress, authorization: accessToken,
      body: JSON.stringify({ projectId: pins.vaultProjectId, accessBundle: bundle, ttl: `${ttl / 1000}s` }),
    });
    const parsed = z.object({ session: z.object({ token: z.string(), createdAt: z.string(), expiresAt: z.string().nullable(),
      accessBundle: z.object({ name: z.string() }).nullable() }) }).safeParse(response.data);
    if (!response.ok || !parsed.success) {
      const problem = z.object({ error: z.string().max(120).optional(), message: z.string().max(512).optional() }).safeParse(response.data);
      const details = problem.success ? problem.data : {};
      const grantHelp = "In Vault, open Access bundles → Options → Manage access.";
      if (details.error === "ProjectMembershipNotFound" || /^You are not a member of this project\b/i.test(details.message ?? "")) {
        throw new VaultError(`Vault refused “${bundle}”. Add the machine identity as a Member of the Agent Vault project. ${grantHelp}`);
      }
      // Vault deliberately gives a missing bundle and an ungranted bundle the same error.
      if (details.error === "AccessBundleNotGranted") {
        throw new VaultError(`“${bundle}” is unavailable to this identity. Check the exact name and grant the identity access. ${grantHelp}`);
      }
      throw new VaultError(`Vault did not create a session for “${bundle}”. Check the project membership, bundle name and identity grant. ${grantHelp}`);
    }
    const session = parsed.data.session;
    const issued = parsePaste(session.token);
    const lifetime = Date.parse(session.expiresAt ?? "") - Date.parse(session.createdAt);
    if (session.accessBundle?.name !== bundle || !Number.isFinite(lifetime) || lifetime <= 0 || lifetime > ttl + 5_000) {
      await selfRevoke(site, issued).catch(() => undefined);
      throw new VaultError("Vault returned a different bundle or a session that lasts too long.");
    }
    return issued;
  } finally {
    await exchange(site.vault + revokeIdentity, "Vault identity token revocation", {
      address: site.vaultAddress, body: JSON.stringify({ accessToken }),
    }, false).catch(() => undefined);
  }
}
