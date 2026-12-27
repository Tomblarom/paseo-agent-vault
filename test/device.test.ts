import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import { settings } from "../shared/contracts";
import { DeviceApprovals } from "../server/device";
import type { Leases } from "../server/leases";

const workspaceId = "fixture-workspace";
const projectId = "71000000-0000-4000-8000-000000000001";
const identityId = "71000000-0000-4000-8000-000000000002";

async function setup(t: TestContext) {
  const marker = randomBytes(24).toString("base64url");
  const sessionMarker = ["agv", randomBytes(24).toString("base64url")].join("_");
  let mode: "allow" | "deny" | "wrong-user" | "pending" | "no-membership" | "no-grant" = "allow";
  const wallTime = Date.now.bind(Date);
  let offset = 0;
  t.mock.method(Date, "now", () => wallTime() + offset);
  let window = 6;
  let origin = "";
  let disclosures = 0;
  let providerStarts = 0;
  let pasteInProgress = false;
  let probes = 0;
  let revocations = 0;
  let wrongScope = false;
  let extraLifetime = 0;
  let expiresDuringMint = false;
  let tokenSettings: Record<string, unknown> = {};
  let endpoint: string | undefined;
  let redirect: string | undefined;
  let unsafeLink = false;
  let observations = 0;
  let slowDown = false;
  const minted: { accessBundle: string; ttl: string }[] = [];
  const installed: string[] = [];
  const fixtures = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    let body = "";
    for await (const chunk of req) body += chunk;
    const respond = (status: number, data: unknown) => { res.writeHead(status).end(JSON.stringify(data)); };
    if (req.url === "/issuer/.well-known/openid-configuration") return respond(200, {
      issuer: origin + "/issuer",
      device_authorization_endpoint: origin + "/device",
      token_endpoint: endpoint ?? origin + "/token",
      jwks_uri: origin + "/keys",
    });
    if (req.url === "/keys") return respond(200, { keys: [{ kty: "RSA" }] });
    if (req.method === "GET" && ["/api/v1/agent-vault/sessions", "/_agent-vault/ca"].includes(req.url ?? "")) {
      probes++;
      if (req.headers.authorization || body) disclosures++;
      return req.url === "/_agent-vault/ca" ? respond(503, {}) : respond(401, {});
    }
    if (req.url === "/device") {
      providerStarts++;
      if (redirect) return res.writeHead(307, { location: redirect }).end();
      if (new URLSearchParams(body).get("scope") !== "openid") disclosures++;
      return respond(200, {
        device_code: marker, user_code: "ABCD-EFGH", verification_uri: origin + "/verify",
        verification_uri_complete: origin + "/verify?code=" + (unsafeLink ? marker : "ABCD-EFGH"), expires_in: window, interval: 1,
      });
    }
    if (req.url === "/token") {
      observations++;
      if (new URLSearchParams(body).get("device_code") !== marker) disclosures++;
      if (slowDown && observations === 1) return respond(400, { error: "slow_down" });
      if (mode === "deny") return respond(400, { error: "access_denied", error_description: marker });
      if (mode === "pending") return respond(400, { error: "authorization_pending" });
      const now = Math.floor(Date.now() / 1000);
      const encoded = Buffer.from(JSON.stringify({
        iss: origin + "/issuer", aud: "public-fixture", sub: mode === "wrong-user" ? "unbound" : "fixture",
        iat: now, exp: now + 300,
      })).toString("base64url");
      return respond(200, { id_token: `header.${encoded}.${marker}`, ...tokenSettings });
    }
    if (req.url === "/api/v1/auth/oidc-auth/login") {
      const parsed = JSON.parse(body);
      if (parsed.identityId !== identityId || !parsed.jwt.endsWith(marker)) disclosures++;
      return mode === "wrong-user"
        ? respond(401, { message: marker })
        : respond(200, { accessToken: marker, expiresIn: 300, accessTokenMaxTTL: 300 });
    }
    if (req.url === "/api/v1/agent-vault/sessions") {
      if (req.headers.authorization !== "Bearer " + marker) disclosures++;
      if (mode === "no-membership") return respond(403, { error: "ProjectMembershipNotFound", message: marker });
      if (mode === "no-grant") return respond(400, { error: "AccessBundleNotGranted", message: marker });
      const parsed = JSON.parse(body);
      minted.push({ accessBundle: parsed.accessBundle, ttl: parsed.ttl });
      const created = Date.now();
      if (expiresDuringMint) offset += 10_000;
      return respond(200, { session: {
        projectId, services: wrongScope ? [{}] : [], skills: [],
        token: sessionMarker, accessBundle: { name: parsed.accessBundle },
        createdAt: new Date(created).toISOString(), expiresAt: new Date(created + 420 * 60_000 + extraLifetime).toISOString(),
      } });
    }
    if (req.url === "/api/v1/auth/token/revoke") {
      if (JSON.parse(body).accessToken !== marker) disclosures++;
      return respond(200, {});
    }
    return respond(404, {});
  });
  await new Promise<void>(resolve => fixtures.listen(0, "127.0.0.1", resolve));
  origin = "http://127.0.0.1:" + (fixtures.address() as AddressInfo).port;
  const pins = {
    issuer: origin + "/issuer", clientId: "public-fixture", vaultUrl: origin, proxyAddress: origin,
    caFingerprint: "", vaultProjectId: projectId, vaultIdentityId: identityId,
    defaultBundle: "read", allowedBundles: ["manage"], approvalMinutes: 300, graceMinutes: 120,
  };
  let hostPins: unknown = pins;
  const leases = {
    approvalInProgress() { return pasteInProgress; },
    view() { return { phase: "unapproved" }; },
    async approvalPins() { return hostPins; },
    async discardIssued(_workspace: string, _site: unknown, issued: string) {
      if (issued !== sessionMarker) disclosures++;
      revocations++;
    },
    async approve(_workspace: string, _revision: string, token: string, trusted: { bundle: string }) {
      if (token !== sessionMarker) disclosures++;
      installed.push(trusted.bundle);
      return { ok: true };
    },
  } as unknown as Leases;
  const devices = new DeviceApprovals(leases);
  devices.update({ status: "ready", revision: "sample", values: settings.schema.parse(pins) });
  t.after(async () => {
    await devices.close();
    await new Promise(resolve => fixtures.close(resolve));
  });
  return { devices, pins, minted, installed,
    advanceBudget: () => { offset += 10_000; },
    setWrongScope: () => { wrongScope = true; },
    setExtraLifetime: () => { extraLifetime = 1; },
    setExpiresDuringMint: () => { expiresDuringMint = true; },
    setTokenSettings: (next: Record<string, unknown>) => { tokenSettings = next; },
    setEndpoint: (next: string) => { endpoint = next; },
    setRedirect: (next: string) => { redirect = next; },
    setUnsafeLink: () => { unsafeLink = true; },
    setSlowDown: () => { slowDown = true; },
    observations: () => observations, revocations: () => revocations,
    setMode: (next: typeof mode) => { mode = next; }, setWindow: (next: number) => { window = next; },
    setPasteInProgress: (next: boolean) => { pasteInProgress = next; },
    setHostPins: (next: unknown) => { hostPins = next; },
    providerStarts: () => providerStarts, probes: () => probes,
    safe: (value: unknown) => !JSON.stringify(value).includes(marker) && !JSON.stringify(value).includes(sessionMarker),
    errors: () => disclosures,
  };
}

async function until(predicate: () => boolean) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (predicate()) return;
    await sleep(50);
  }
  assert.fail("Device request did not reach expected state");
}

test("keeps the original request and mints exactly the requested bundle with the fixed TTL", async t => {
  const f = await setup(t);
  const a = await f.devices.start(workspaceId, "read", "Inspect sample records");
  assert.equal(a.bundle, "read");
  assert.equal(a.status, "ready");
  assert.equal(a.code, "ABCD-EFGH");
  const automatic = await f.devices.start(workspaceId, undefined, undefined, false, true);
  assert.deepEqual(automatic, a);
  const second = await f.devices.start(workspaceId, "manage", "Another reason");
  assert.equal(second.bundle, "read");
  assert.equal(second.reason, a.reason);
  assert.equal(f.providerStarts(), 1);
  await until(() => f.devices.view(workspaceId).status === "complete");
  f.advanceBudget();
  await f.devices.start(workspaceId, "manage");
  await until(() => f.devices.view(workspaceId).status === "complete");
  assert.deepEqual(f.minted, [{ accessBundle: "read", ttl: "25200s" }, { accessBundle: "manage", ttl: "25200s" }]);
  assert.deepEqual(f.installed, ["read", "manage"]);
  assert.ok(f.safe([a, second, f.devices.view(workspaceId)]));
  assert.equal(f.errors(), 0);
});

test("rejects unlisted bundles and altered settings before contacting the provider", async t => {
  const f = await setup(t);
  assert.equal((await f.devices.start(workspaceId, "other")).status, "blocked");
  f.setPasteInProgress(true);
  assert.match((await f.devices.start(workspaceId)).message ?? "", /already being checked/);
  f.setPasteInProgress(false);
  f.devices.update({
    status: "ready", revision: "tampered", values: settings.schema.parse({ ...f.pins, issuer: "https://id.example.com" }),
  });
  const result = await f.devices.start(workspaceId);
  assert.match(result.message ?? "", /do not match/);
  assert.equal(f.providerStarts(), 0);
  assert.equal(f.minted.length, 0);
  assert.deepEqual((await f.devices.test()).map(step => step.step), ["Host lock"]);
});

test("drops denied, wrong, canceled, expired and stopped requests without minting", async t => {
  const f = await setup(t);
  f.setMode("deny");
  await f.devices.start(workspaceId);
  await until(() => f.devices.view(workspaceId).status === "error");
  assert.match(f.devices.view(workspaceId).message ?? "", /denied/);
  f.advanceBudget();
  f.setMode("wrong-user");
  await f.devices.start(workspaceId);
  await until(() => f.devices.view(workspaceId).status === "error");
  assert.match(f.devices.view(workspaceId).message ?? "", /identity login/);
  f.advanceBudget();
  f.setMode("pending");
  await f.devices.start(workspaceId);
  assert.equal(f.devices.cancel(workspaceId).status, "idle");
  f.advanceBudget();
  f.setWindow(1);
  await f.devices.start(workspaceId);
  await until(() => f.devices.view(workspaceId).status === "error");
  assert.match(f.devices.view(workspaceId).message ?? "", /expired/);
  f.advanceBudget();
  f.setWindow(6);
  await f.devices.start(workspaceId);
  await f.devices.close();
  assert.equal(f.devices.view(workspaceId).verificationUrl, null);
  assert.equal(f.minted.length, 0);
  assert.equal(f.errors(), 0);
});

test("requires host pins for paste even when passkey setup is empty", async t => {
  const f = await setup(t);
  const addresses = {
    vaultUrl: f.pins.vaultUrl, proxyAddress: f.pins.proxyAddress, approvalMinutes: 300, graceMinutes: 120,
  };
  f.setHostPins(undefined);
  f.devices.update({ status: "ready", revision: "sample", values: settings.schema.parse(addresses) });
  await assert.rejects(f.devices.pasteSite(), /Lock these settings/);
  f.setHostPins(addresses);
  assert.equal((await f.devices.pasteSite()).vault, addresses.vaultUrl);
  f.devices.update({
    status: "ready", revision: "changed", values: settings.schema.parse({ ...addresses, vaultUrl: "https://vault.example.com" }),
  });
  await assert.rejects(f.devices.pasteSite(), /do not match/);
});


test("connection checks before locking send no credentials and name an unreachable field", async t => {
  const f = await setup(t);
  f.setHostPins(undefined);
  const results = await f.devices.test();
  assert.ok(results.some(result => result.step === "Address format" && result.ok));
  assert.ok(results.some(result => result.step === "Vault URL" && result.ok));
  assert.ok(results.some(result => result.step === "Proxy address" && !result.ok));
  assert.equal(f.probes(), 2);
  assert.equal(f.errors(), 0);
});


test("names the requested bundle and gives distinct membership and grant instructions", async t => {
  const f = await setup(t);
  for (const [mode, guidance] of [
    ["no-membership", /Add the machine identity as a Member/],
    ["no-grant", /Check the exact name and grant the identity access/],
  ] as const) {
    f.advanceBudget();
    f.setMode(mode);
    await f.devices.start(workspaceId, "manage");
    await until(() => f.devices.view(workspaceId).status === "error");
    const result = f.devices.view(workspaceId);
    assert.match(result.message ?? "", guidance);
    assert.match(result.message ?? "", /“manage”.*Access bundles → Options → Manage access/);
    assert.ok(f.safe(result));
  }
});

test("throttles canceled starts and ignores a cancel addressed to another request", async t => {
  const f = await setup(t);
  f.setMode("pending");
  const first = await f.devices.start(workspaceId, "read");
  f.devices.cancel(workspaceId, first.requestId!);
  assert.equal((await f.devices.start(workspaceId, "manage")).status, "blocked");
  assert.equal(f.providerStarts(), 1);
  f.advanceBudget();
  const next = await f.devices.start(workspaceId, "manage");
  assert.equal(f.devices.cancel(workspaceId, first.requestId!).requestId, next.requestId);
  assert.equal(f.devices.view(workspaceId).bundle, "manage");
});

for (const [label, prepare] of [
  ["a session with extra scope", (f: Awaited<ReturnType<typeof setup>>) => f.setWrongScope()],
  ["a session over its TTL by a millisecond", (f: Awaited<ReturnType<typeof setup>>) => f.setExtraLifetime()],
  ["a session received after deadline", (f: Awaited<ReturnType<typeof setup>>) => f.setExpiresDuringMint()],
] as const) {
  test(`queues revocation for ${label}`, async t => {
    const f = await setup(t);
    prepare(f);
    await f.devices.start(workspaceId);
    await until(() => f.revocations() === 1);
    assert.deepEqual(f.installed, []);
    assert.equal(f.minted.length, 1);
  });
}

test("refuses a provider response with a refresh token", async t => {
  const f = await setup(t);
  f.setTokenSettings({ refresh_token: "unused-test-value" });
  await f.devices.start(workspaceId);
  await until(() => f.devices.view(workspaceId).status === "error");
  assert.match(f.devices.view(workspaceId).message ?? "", /no refresh token/);
  assert.equal(f.minted.length, 0);
});

test("rejects foreign discovery endpoints, redirects and unsafe approval links", async t => {
  const f = await setup(t);
  f.setEndpoint("https://other.example.com/token");
  assert.equal((await f.devices.start(workspaceId)).status, "error");
  assert.equal(f.providerStarts(), 0);
  f.setEndpoint(f.pins.vaultUrl + "/token");
  f.setRedirect(f.pins.vaultUrl + "/token");
  f.advanceBudget();
  assert.equal((await f.devices.start(workspaceId)).status, "error");
  f.setRedirect("");
  f.setUnsafeLink();
  f.advanceBudget();
  const result = await f.devices.start(workspaceId);
  assert.equal(result.status, "error");
  assert.ok(f.safe(result));
  assert.equal(result.verificationUrl, null);
  assert.equal(f.observations(), 0);
});

test("adds five seconds to the next poll after slow_down", async t => {
  const f = await setup(t);
  f.setMode("pending");
  f.setSlowDown();
  f.setWindow(12);
  await f.devices.start(workspaceId);
  await until(() => f.observations() === 1);
  await sleep(2000);
  assert.equal(f.observations(), 1);
  for (let attempt = 0; attempt < 50 && f.observations() < 2; attempt++) await sleep(100);
  assert.equal(f.observations(), 2);
  assert.equal(f.minted.length, 0);
});
