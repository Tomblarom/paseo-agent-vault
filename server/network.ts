import { X509Certificate } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP, SocketAddress } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Agent, fetch, ProxyAgent, type Response } from "undici";
import { z } from "zod";
import type { VaultSettings } from "../shared/contracts";

export class VaultError extends Error {}

export const endpointsSchema = z.object({
  vault: z.string(),
  proxy: z.string(),
  vaultAddress: z.string().optional(),
  proxyAddress: z.string().optional(),
  pin: z.string().optional(),
});
export type Endpoints = z.output<typeof endpointsSchema>;

export const serviceSchema = z.object({
  name: z.string().max(256),
  type: z.string(),
  hosts: z.array(z.string()).max(100),
  url: z.string().nullable(),
  transport: z.string().optional(),
  status: z.string(),
  allowedMethods: z.array(z.string()).nullable(),
  allowedPathPrefixes: z.array(z.string()).nullable(),
  allowedTools: z.array(z.string()).nullable(),
});
export type VaultService = z.output<typeof serviceSchema>;
const discovered = z.object({
  session: z.object({ expiresAt: z.string().nullable(), accessBundle: z.string().max(64).nullable().optional() }),
  services: z.array(serviceSchema).max(250),
});
const credentialPattern = /agv_[A-Za-z0-9_-]+/g;
const outputLimit = 32_768;
const responseLimit = 524_288;
const timeoutMs = 12_000;
const sessionPath = "/api/v1/agent-vault/session";

export function redact(text: string, token?: string): string {
  let safe = text.replace(credentialPattern, "[redacted]");
  if (token) {
    for (const encoded of [Buffer.from(token).toString("base64"), proxyCredential(token)]) {
      safe = safe.replaceAll(encoded.replace(/=+$/, ""), "[redacted]");
    }
  }
  return safe;
}

const logSecrets = [
  credentialPattern,
  /\beyJ[\w-]*\.[\w-]*(?:\.[\w-]*)?/g,
  /\b(?:Bearer|Basic)\s+[^\s"']+/gi,
  /(?<=\/\/)[^\s/@"']+@/g,
  /(?<=[?#])[^\s"']+/g,
  /[A-Za-z0-9_+/=-]{24,}/g,
];

/** One scrubbed log line for a failure the plugin did not expect. A VaultError is already reported. */
export function logUnexpected(context: string, error: unknown): void {
  if (error instanceof VaultError) return;
  const scrub = (text: string) => logSecrets.reduce((safe, pattern) => safe.replace(pattern, "[redacted]"), text)
    .replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0, 300);
  if (!(error instanceof Error)) {
    console.error(`[agent-vault] ${context}: non-Error ${typeof error}`);
    return;
  }
  // Parser errors quote their input, so only their name is safe.
  const message = error instanceof SyntaxError ? "" : scrub(error.message);
  const code = (error.cause as { code?: unknown } | undefined)?.code;
  console.error(`[agent-vault] ${context}: ${scrub(error.name)}${message ? ": " + message : ""}` +
    (typeof code === "string" ? ` (cause ${scrub(code)})` : ""));
}

function proxyCredential(token: string): string {
  return Buffer.from("x-agent-vault:" + token).toString("base64");
}

export function parsePaste(paste: string): string {
  const clean = paste.trim();
  if (/^agv_[A-Za-z0-9_-]{20,512}$/.test(clean)) return clean;
  const tokens = new Set(clean.match(credentialPattern) ?? []);
  const known = /(?:--session-token(?:\s+|=)|INFISICAL_AGENT_VAULT_SESSION_TOKEN\s*=|x-agent-vault:)[\s'"]*(agv_[A-Za-z0-9_-]{20,512})(?![A-Za-z0-9_-])/g;
  const matches = [...clean.matchAll(known)];
  if (tokens.size === 1 && matches.length > 0 && tokens.has(matches[0][1])) return matches[0][1];
  throw new VaultError("Paste an Agent Vault session token or its copied command.");
}

export function publicOrigin(raw: string, proxy = false): string | null {
  try {
    const cleaned = raw.trim();
    if (!cleaned) return null;
    const url = new URL(proxy && !cleaned.includes("://") ? "http://" + cleaned : cleaned);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
        url.pathname !== "/" || url.search || url.hash || /agv_/i.test(url.origin)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function normalizedIp(address: string): string {
  return address.replace(/^\[|\]$/g, "").toLowerCase();
}

export function privateAddress(address: string): boolean {
  const ip = normalizedIp(address);
  if (ip.includes("%")) return false;
  if (isIP(ip) === 6) {
    const canonical = new SocketAddress({ address: ip, family: "ipv6" }).address;
    if (canonical.startsWith("::ffff:")) {
      const mapped = canonical.slice(7);
      if (isIP(mapped) === 4) return privateAddress(mapped);
    }
    return canonical === "::1" || /^f[cd]/.test(canonical) || /^fe[89ab]/.test(canonical);
  }
  if (isIP(ip) !== 4) return false;
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

function fingerprint(input: string): string {
  return input.trim().replace(/^sha256:/i, "").replace(/:/g, "").toLowerCase();
}

export async function pinPlainHttp(origin: string, allowPublic: boolean): Promise<string | undefined> {
  const url = new URL(origin);
  if (url.protocol !== "http:") return undefined;
  const host = normalizedIp(url.hostname);
  if (isIP(host)) {
    if (!allowPublic && !privateAddress(host)) throw new VaultError("Public plain HTTP is disabled.");
    return host;
  }
  let addresses: Awaited<ReturnType<typeof lookup>>[];
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    throw new VaultError("The Vault or proxy address could not be resolved.");
  }
  if (!addresses.length || (!allowPublic && addresses.some(entry => !privateAddress(entry.address)))) {
    throw new VaultError("Public plain HTTP is disabled.");
  }
  return (addresses.find(entry => entry.family === 4) ?? addresses[0]).address;
}

export async function bindEndpoints(values: VaultSettings): Promise<Endpoints> {
  const vault = publicOrigin(values.vaultUrl);
  const proxy = publicOrigin(values.proxyAddress, true);
  if (!vault || !proxy) throw new VaultError("Set the Vault URL and proxy address in Agent Vault settings.");
  const pin = values.caFingerprint ? fingerprint(values.caFingerprint) : undefined;
  if (pin && !/^[a-f0-9]{64}$/.test(pin)) throw new VaultError("Enter a SHA-256 CA fingerprint.");
  const [vaultAddress, proxyAddress] = await Promise.all([
    pinPlainHttp(vault, values.allowPublicPlainHttp),
    pinPlainHttp(proxy, values.allowPublicPlainHttp),
  ]);
  return { vault, proxy, vaultAddress, proxyAddress, pin };
}

export function directAgent(address?: string): Agent {
  return new Agent({ connect: { ...pinnedConnect(address), rejectUnauthorized: true } });
}

function pinnedConnect(address?: string): Pick<import("node:net").TcpNetConnectOpts, "lookup"> {
  if (!address) return {};
  return {
    lookup: (_name, options, callback) => {
      const family = isIP(address);
      if (options.all) callback(null, [{ address, family }]);
      else callback(null, address, family);
    },
  };
}

async function readBounded(response: Response, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = "";
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) return { text: text + decoder.decode(), truncated: false };
      const remaining = maxBytes - length;
      if (next.value.length > remaining) {
        text += decoder.decode(next.value.subarray(0, remaining), { stream: true });
        return { text, truncated: true };
      }
      length += next.value.length;
      text += decoder.decode(next.value, { stream: true });
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function json(response: Response): Promise<unknown> {
  const body = await readBounded(response, responseLimit);
  if (!response.ok || body.truncated) throw new VaultError("The Vault returned an invalid response.");
  try {
    return JSON.parse(body.text);
  } catch {
    throw new VaultError("The Vault returned an invalid response.");
  }
}

export async function boundedJson(response: Response): Promise<unknown> {
  const body = await readBounded(response, responseLimit);
  if (body.truncated) throw new VaultError("The server response is too large.");
  try { return JSON.parse(body.text); }
  catch { throw new VaultError("The server returned an invalid response."); }
}

async function vaultCall(site: Endpoints, token: string, operation: string, method = "GET"): Promise<unknown> {
  const dispatcher = directAgent(site.vaultAddress);
  try {
    const response = await fetch(site.vault + sessionPath + operation, {
      method, dispatcher, signal: AbortSignal.timeout(timeoutMs), redirect: "error",
      headers: { authorization: "Bearer " + token },
    });
    if (response.status === 401 || response.status === 403) return null;
    if (method === "POST" && response.ok) return true;
    return await json(response);
  } finally {
    await dispatcher.destroy();
  }
}

export async function discover(site: Endpoints, token: string):
  Promise<{ expiresAt: number; services: VaultService[]; bundle?: string | null } | null> {
  const response = await vaultCall(site, token, "/services");
  if (response === null) return null;
  const parsed = discovered.safeParse(response);
  if (!parsed.success) throw new VaultError("Vault session discovery is unavailable on this server.");
  const expiresAt = parsed.data.session.expiresAt === null ? Infinity : Date.parse(parsed.data.session.expiresAt);
  if (Number.isNaN(expiresAt)) throw new VaultError("The Vault session has an invalid expiration.");
  return {
    expiresAt,
    bundle: parsed.data.session.accessBundle ?? null,
    services: parsed.data.services.filter(service => service.status === "ready" &&
      (service.type === "http" || (service.type === "mcp" && service.transport === "streamable-http"))),
  };
}

export async function verifyProxy(site: Endpoints, token: string): Promise<string> {
  const dispatcher = directAgent(site.proxyAddress);
  try {
    const advertised = await fetch(site.proxy + "/_agent-vault/ca", {
      dispatcher, redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    }).then(json);
    const certificate = z.object({ certificate: z.string() }).safeParse(advertised);
    if (!certificate.success) throw new VaultError("Proxy CA verification is unavailable.");
    const pem = new X509Certificate(certificate.data.certificate);
    const actual = fingerprint(pem.fingerprint256);
    if (site.pin) {
      if (site.pin !== actual) throw new VaultError("The proxy CA does not match the saved fingerprint.");
    } else {
      // Undocumented CLI compatibility route, verified on Infisical v0.167.31.
      // The public setup uses the administrator's SHA-256 pin from Vault.
      const trusted = await vaultCall(site, token, "/proxy-ca-fingerprints").catch(() => null);
      const fingerprints = z.object({ fingerprints: z.array(z.string()) }).safeParse(trusted);
      if (!fingerprints.success) throw new VaultError("Copy the proxy's SHA-256 fingerprint from Vault into Agent Vault settings.");
      if (!fingerprints.data.fingerprints.some(expected => fingerprint(expected) === actual)) {
        throw new VaultError("The proxy CA does not match Vault.");
      }
    }
    return pem.toString();
  } finally {
    await dispatcher.destroy();
  }
}

export async function selfRevoke(site: Endpoints, token: string): Promise<void> {
  const result = await vaultCall(site, token, "/revoke", "POST");
  if (result !== true) throw new VaultError("Vault has not confirmed revocation.");
}

export function transport(site: Endpoints, token: string, ca: string): ProxyAgent {
  return new ProxyAgent({
    uri: site.proxy,
    token: "Basic " + proxyCredential(token),
    requestTls: { ca, rejectUnauthorized: true },
    proxyTls: { ...pinnedConnect(site.proxyAddress), rejectUnauthorized: true },
  });
}

function matchesHost(target: URL, pattern: string): boolean {
  const wildcard = pattern.startsWith("*.");
  const rule = pattern.toLowerCase().replace(/^\*\./, "");
  if (!rule || /[/@?#\\%\s]/.test(rule)) return false;
  try {
    const allowed = new URL("https://" + rule);
    if (target.port !== allowed.port) return false;
    return wildcard ? target.hostname.endsWith("." + allowed.hostname)
      : target.hostname === allowed.hostname;
  } catch {
    return false;
  }
}

export function httpTarget(service: VaultService, relative: string, host?: string): URL {
  if (!relative.startsWith("/") || relative.startsWith("//") || /[\\\u0000-\u0020]/.test(relative)) {
    throw new VaultError("Use a relative HTTPS path beginning with one slash.");
  }
  const exact = service.hosts.filter(value => !value.includes("*"));
  const chosen = host || (exact.length === 1 && service.hosts.length === 1 ? exact[0] : "");
  if (!chosen || /[/@?#\\%\s]/.test(chosen)) throw new VaultError("Specify a host listed for this service.");
  let target: URL;
  try {
    target = new URL("https://" + chosen + relative);
  } catch {
    throw new VaultError("Specify a valid service host and relative path.");
  }
  if (target.hash || !service.hosts.some(pattern => matchesHost(target, pattern))) {
    throw new VaultError("The destination is outside this Vault service.");
  }
  if (service.allowedPathPrefixes) {
    const rawPath = relative.split("?", 1)[0];
    if (target.pathname !== rawPath || /[%\x7f;]|\/\//.test(rawPath) ||
        !service.allowedPathPrefixes.some(prefix => {
          const base = prefix.replace(/\/$/, "");
          return prefix.startsWith("/") && (rawPath === base || rawPath.startsWith(base + "/"));
        })) throw new VaultError("The path is outside this Vault service.");
  }
  return target;
}

function formatOutput(text: string, token: string): string {
  const safe = redact(text, token);
  return safe.slice(0, outputLimit) + (safe.length > outputLimit ? "\n[response truncated]" : "");
}

export async function httpCall(dispatcher: ProxyAgent, signal: AbortSignal, target: URL, method: string, body: string | undefined, token: string) {
  const response = await fetch(target, {
    dispatcher, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
    method, body, headers: body === undefined ? undefined : { "content-type": "application/json" },
  });
  const result = await readBounded(response, responseLimit);
  signal.throwIfAborted();
  if (!response.ok) return { ok: false, text: "Protected service returned HTTP " + response.status + "." };
  if (result.truncated) return { ok: false, text: "[response truncated] HTTP response exceeded the transport limit." };
  return { ok: true, text: formatOutput(result.text, token) };
}

export async function mcpCall(dispatcher: ProxyAgent, leaseSignal: AbortSignal, endpoint: string,
  call: { name: string; args: Record<string, unknown> } | undefined, allowedTools: string[] | null, token: string) {
  const target = new URL(endpoint);
  if (target.protocol !== "https:" || target.username || target.password || target.hash) {
    throw new VaultError("This MCP service needs a valid HTTPS endpoint.");
  }
  const signal = AbortSignal.any([leaseSignal, AbortSignal.timeout(timeoutMs)]);
  const client = new Client({ name: "paseo-agent-vault", version: "0.2.0" });
  let truncated = false;
  let received = 0;
  const remote = new StreamableHTTPClientTransport(target, {
    fetch: async (input, init) => {
      const outgoing = new URL(String(input));
      if (outgoing.href !== target.href) throw new VaultError("MCP requests must use the approved endpoint.");
      const response = await fetch(outgoing, {
        ...init, dispatcher, redirect: "error", signal: init?.signal ? AbortSignal.any([init.signal as AbortSignal, signal]) : signal,
      } as Parameters<typeof fetch>[1]);
      const bounded = response.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          received += chunk.length;
          if (received > responseLimit) {
            truncated = true;
            controller.error(new Error("MCP response exceeded the transport limit"));
          } else controller.enqueue(chunk);
        },
      }));
      return new globalThis.Response(bounded, {
        status: response.status, statusText: response.statusText, headers: [...response.headers],
      });
    },
  });
  try {
    await client.connect(remote, { signal, timeout: timeoutMs });
    const result = call
      ? await client.callTool({ name: call.name, arguments: call.args }, undefined, { signal, timeout: timeoutMs })
      : await client.listTools(undefined, { signal, timeout: timeoutMs }).then(({ tools }) => ({
          tools: allowedTools ? tools.filter(tool => allowedTools.includes(tool.name)) : tools,
        }));
    signal.throwIfAborted();
    if ("isError" in result && result.isError === true) {
      return { ok: false, text: "The protected MCP tool returned an error." };
    }
    return { ok: true, text: formatOutput(JSON.stringify(result), token) };
  } catch (error) {
    if (truncated) throw new VaultError("[response truncated] MCP response exceeded the transport limit.");
    throw error;
  } finally {
    if (remote.sessionId && !signal.aborted) await remote.terminateSession().catch(() => undefined);
    await client.close().catch(() => undefined);
  }
}
