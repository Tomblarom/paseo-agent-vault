import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { MockAgent, type ProxyAgent } from "undici";
import { bindEndpoints, httpCall, httpTarget, logUnexpected, mcpCall, parsePaste, privateAddress, publicOrigin, redact, VaultError, type VaultService } from "../server/network";
import { settings } from "../shared/contracts";

const synthetic = ["agv", "_", "sample".repeat(5)].join("");

test("extracts a single literal token without interpreting a copied command", () => {
  assert.equal(parsePaste(synthetic), synthetic);
  assert.equal(parsePaste("infisical agent-vault run --session-token='" + synthetic + "' -- command"), synthetic);
  assert.equal(parsePaste("export INFISICAL_AGENT_VAULT_SESSION_TOKEN=\"" + synthetic + "\""), synthetic);
  assert.throws(() => parsePaste("echo " + synthetic));
  assert.throws(() => parsePaste("--session-token " + synthetic + " --session-token " + synthetic + "2"));
  assert.equal(redact("Header: " + synthetic), "Header: [redacted]");
});

test("supports a private proxy by default and confirms public plain HTTP opt-in", async () => {
  const values = settings.schema.parse({ vaultUrl: "https://vault.example.com", proxyAddress: "127.0.0.1:17323" });
  assert.equal(values.graceMinutes, 120);
  assert.equal((await bindEndpoints(values)).proxyAddress, "127.0.0.1");
  const openProxy = { ...values, proxyAddress: "192.0.2.14:17323" };
  await assert.rejects(bindEndpoints(openProxy), /Public plain HTTP is disabled/);
  assert.equal((await bindEndpoints({ ...openProxy, allowPublicPlainHttp: true })).proxyAddress, "192.0.2.14");
  assert.equal(publicOrigin("https://user:pass@vault.example.com"), null);
  assert.equal(publicOrigin("https://vault.example.com/elsewhere"), null);
  assert.equal(privateAddress("[::1]"), true);
  assert.equal(privateAddress("172.31.0.1"), true);
  assert.equal(privateAddress("172.32.0.1"), false);
});

const service: VaultService = {
  name: "fixture", type: "http", hosts: ["api.example.com"], url: null, status: "ready",
  allowedMethods: ["GET"], allowedPathPrefixes: ["/data"], allowedTools: null,
};

test("derives the HTTPS origin from the authorized service", () => {
  assert.equal(httpTarget(service, "/data?limit=1").href, "https://api.example.com/data?limit=1");
  assert.throws(() => httpTarget(service, "//another.example.com/data"));
  assert.throws(() => httpTarget(service, "/data", "api.example.com:8443"));
  assert.throws(() => httpTarget(service, "/data", "api.example.com.other.test"));
  const wildcard = { ...service, hosts: ["*.example.com"] };
  assert.equal(httpTarget(wildcard, "/data", "one.example.com").hostname, "one.example.com");
  assert.throws(() => httpTarget(wildcard, "/data", "example.com"));
});

test("HTTP output strips credential forms, drops oversized bodies and rejects redirects", async t => {
  const mock = new MockAgent();
  t.after(() => mock.close());
  mock.disableNetConnect();
  const upstream = mock.get("https://api.example.com");
  const marker = ["agv", randomBytes(24).toString("hex")].join("_");
  const basic = Buffer.from("x-agent-vault:" + marker).toString("base64");
  upstream.intercept({ path: "/data" }).reply(200, marker + " " + basic);
  const dispatcher = mock as unknown as ProxyAgent;
  const call = () => httpCall(dispatcher, new AbortController().signal, httpTarget(service, "/data"), "GET", undefined, marker);
  assert.equal((await call()).text, "[redacted] [redacted]");
  upstream.intercept({ path: "/data" }).reply(200, "x".repeat(530_000));
  assert.deepEqual(await call(), { ok: false, text: "[response truncated] HTTP response exceeded the transport limit." });
  upstream.intercept({ path: "/data" }).reply(302, "", { headers: { location: "/next" } });
  await assert.rejects(call, { name: "TypeError" });
});

test("MCP uses the fixed endpoint, filters discovery, redacts output and terminates the session", async t => {
  const mock = new MockAgent();
  t.after(() => mock.close());
  mock.disableNetConnect();
  const upstream = mock.get("https://api.example.com");
  const marker = ["agv", randomBytes(24).toString("hex")].join("_");
  const dispatcher = mock as unknown as ProxyAgent;
  const headers = { "content-type": "application/json", "mcp-session-id": "sample-session" };
  const rpc = (method: string, result: unknown) => upstream.intercept({
    method: "POST", path: "/mcp", body: value => JSON.parse(String(value)).method === method,
  }).reply(200, options => ({
    jsonrpc: "2.0", id: JSON.parse(String(options.body)).id, result,
  }), { headers });
  rpc("initialize", { capabilities: { tools: {} }, protocolVersion: "2025-11-25",
    serverInfo: { name: "sample", version: "1" } });
  upstream.intercept({ method: "POST", path: "/mcp", body: value =>
    JSON.parse(String(value)).method === "notifications/initialized",
  }).reply(202, "");
  rpc("tools/list", { tools: [
    { name: "allowed", description: marker, inputSchema: { type: "object" } },
    { name: "other", inputSchema: { type: "object" } },
  ] });
  upstream.intercept({ method: "DELETE", path: "/mcp", headers: { "mcp-session-id": "sample-session" } }).reply(204, "");
  const output = await mcpCall(dispatcher, new AbortController().signal, "https://api.example.com/mcp", undefined, ["allowed"], marker);
  assert.ok(output.ok && output.text.includes("[redacted]"));
  assert.ok(!output.text.includes(marker) && !output.text.includes("other"));
  mock.assertNoPendingInterceptors();
});

test("unexpected errors are logged by name with a scrubbed message", t => {
  const log = t.mock.method(console, "error", () => undefined);
  const line = () => String(log.mock.calls.at(-1)!.arguments[0]);
  const jwt = ["eyJ" + randomBytes(9).toString("base64url"), randomBytes(12).toString("base64url"),
    randomBytes(12).toString("base64url")].join(".");
  const opaque = randomBytes(24).toString("base64url");
  const shortSecret = randomBytes(6).toString("hex");
  logUnexpected("Vault action", new TypeError(
    `fetch ${synthetic} ${jwt} Bearer ${shortSecret} https://user:${shortSecret}@vault.example.com/x?code=${shortSecret}\n${opaque}`,
    { cause: { code: "ECONNREFUSED" } }));
  assert.match(line(), /^\[agent-vault\] Vault action: TypeError: fetch \[redacted\]/);
  assert.match(line(), /vault\.example\.com\/x\?\[redacted\]/);
  assert.match(line(), /\(cause ECONNREFUSED\)$/);
  for (const secret of [synthetic, jwt, shortSecret, opaque, "\n"]) assert.ok(!line().includes(secret));
  logUnexpected("Vault action", new SyntaxError(`Unexpected token, "${shortSecret}" is not valid JSON`));
  assert.equal(line(), "[agent-vault] Vault action: SyntaxError");
  logUnexpected("Vault action", synthetic);
  assert.equal(line(), "[agent-vault] Vault action: non-Error string");
  const calls = log.mock.callCount();
  logUnexpected("Vault action", new VaultError("Already shown in the panel."));
  assert.equal(log.mock.callCount(), calls);
});
