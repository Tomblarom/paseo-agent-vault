import { test } from "node:test";
import assert from "node:assert/strict";
import { bindEndpoints, httpTarget, parsePaste, privateAddress, publicOrigin, redact, type VaultService } from "../server/network";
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
  const openProxy = { ...values, proxyAddress: "93.184.215.14:17323" };
  await assert.rejects(bindEndpoints(openProxy), /Public plain HTTP is disabled/);
  assert.equal((await bindEndpoints({ ...openProxy, allowPublicPlainHttp: true })).proxyAddress, "93.184.215.14");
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
