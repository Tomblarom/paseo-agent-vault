import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ProxyAgent } from "undici";
import { Leases } from "../server/leases";
import { Journal } from "../server/journal";
import { minute, settings } from "../shared/contracts";
import type { VaultService } from "../server/network";

const sampleService: VaultService = {
  name: "fixture", type: "http", hosts: ["api.example.com"], url: null, status: "ready",
  allowedMethods: ["GET"], allowedPathPrefixes: ["/data"], allowedTools: null,
};
const session = () => ["agv", randomBytes(24).toString("hex")].join("_");

async function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-01-01T00:00:00Z") });
  const directory = await mkdtemp(join(tmpdir(), "vault-lease-test-"));
  const values = settings.schema.parse({ vaultUrl: "https://vault.example.com", proxyAddress: "127.0.0.1:17323" });
  let expiresAt = Date.now() + 7 * 60 * minute;
  let offline = false;
  let bundle: string | undefined;
  let proxyCheck = async () => "sample-ca";
  const revoked = new Set<string>();
  const network = {
    async bindEndpoints() { return { vault: values.vaultUrl, proxy: "http://" + values.proxyAddress }; },
    async discover(_site: unknown, token: string) {
      if (offline) throw new Error(token);
      return revoked.has(token) ? null : { expiresAt, services: [sampleService], bundle };
    },
    verifyProxy() { return proxyCheck(); },
    async selfRevoke(_site: unknown, token: string) {
      if (offline) throw new Error(token);
      revoked.add(token);
    },
    transport() { return new ProxyAgent("http://127.0.0.1:17323"); },
  };
  const notices: unknown[] = [];
  const notifications = { async send(notice: unknown) {
    notices.push(notice);
    return { status: "sent" };
  } } as unknown as ConstructorParameters<typeof Leases>[0];
  const instances: Leases[] = [];
  async function start(durable?: ConstructorParameters<typeof Leases>[3]) {
    const leases = new Leases(notifications, () => "off", network, durable);
    instances.push(leases);
    leases.setConfig({ status: "ready", values, revision: "sample" });
    activity(leases);
    await leases.start(directory);
    return leases;
  }
  t.after(async () => {
    await Promise.all(instances.map(leases => leases.close()));
    await rm(directory, { recursive: true, force: true });
  });
  return { start, directory, notices, revoked, offline: (value: boolean) => { offline = value; },
    setBundle: (value: string) => { bundle = value; },
    setExpiration: (value: number) => { expiresAt = value; },
    setProxyCheck: (value: typeof proxyCheck) => { proxyCheck = value; } };
}

function activity(leases: Leases, list: (options: { page: { cursor?: string } }) => unknown = () => page()) {
  leases.setPaseo({
    agents: { list },
    workspaces: { ref: (id: string) => ({ refresh: async () => ({ id, archivingAt: null }) }) },
  } as unknown as Parameters<Leases["setPaseo"]>[0]);
}
function page(items: unknown[] = [], nextCursor: string | null = null) {
  return { entries: items.map(agent => ({ agent })), pageInfo: { hasMore: nextCursor !== null, nextCursor } };
}

test("drain follows all pages and respects work and in-flight calls until the hard cutoff", async t => {
  const { start } = await fixture(t);
  const leases = await start();
  assert.throws(() => leases.getAccess("workspace"));
  assert.equal((await leases.approve("workspace", "sample", session())).ok, true);
  assert.throws(() => leases.getAccess("other"));
  const view = leases.view("workspace");
  assert.equal(view.softAt! - Date.now(), 300 * minute);
  assert.equal(view.hardAt! - view.softAt!, 120 * minute);
  let snapshot = { workspaceId: "workspace", status: "idle", backgroundWork: { count: 1, runningCount: 1 } };
  activity(leases, ({ page: { cursor } }) => cursor ? page([snapshot]) : page([], "page-two"));
  t.mock.timers.setTime(view.softAt!);
  await leases.refresh();
  assert.equal(leases.view("workspace").phase, "draining");
  snapshot = { ...snapshot, backgroundWork: { count: 1, runningCount: 0 } };
  const access = leases.getAccess("workspace");
  await leases.refresh();
  assert.equal(access.signal.aborted, false);
  t.mock.timers.setTime(view.hardAt!);
  assert.throws(() => leases.getAccess("workspace"));
  await leases.refresh();
  assert.equal(access.signal.aborted, true);
  access.finish();
});

test("unknown activity waits; an idle snapshot withdraws access without waiting for hard cutoff", async t => {
  const { start } = await fixture(t);
  const leases = await start();
  assert.equal((await leases.approve("workspace", "sample", session())).ok, true);
  t.mock.timers.setTime(leases.view("workspace").softAt!);
  activity(leases, () => page([{ workspaceId: "workspace", status: "idle" }]));
  await leases.refresh();
  assert.equal(leases.view("workspace").phase, "draining");
  activity(leases, () => page([{ workspaceId: "workspace", status: "idle", backgroundWork: { count: 0 } }]));
  await leases.refresh();
  assert.throws(() => leases.getAccess("workspace"));
});

function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

test("a revoke racing proxy verification cancels approval and preserves revocation across restart", async t => {
  const f = await fixture(t);
  const leases = await f.start();
  const token = session();
  const started = gate<void>();
  const verified = gate<string>();
  f.setProxyCheck(() => { started.resolve(); return verified.promise; });
  const approval = leases.approve("workspace", "sample", token);
  await started.promise;
  assert.equal((await leases.revoke("workspace")).ok, true);
  f.offline(true);
  verified.resolve("");
  const result = await approval;
  assert.equal(result.ok, false);
  assert.ok(!JSON.stringify(result).includes(token));
  assert.throws(() => leases.getAccess("workspace"));
  await leases.close();
  const recovered = await f.start();
  await recovered.refresh();
  assert.equal(recovered.view("workspace").pending, 1);
  f.offline(false);
  t.mock.timers.setTime(Date.now() + 60_000);
  await recovered.refresh();
  assert.equal(recovered.view("workspace").pending, 0);
  assert.equal(f.revoked.has(token), true);
});

test("recovery revalidates the original deadlines and closes a session on Vault failure", async t => {
  const f = await fixture(t);
  const first = await f.start();
  const token = session();
  assert.equal((await first.approve("workspace", "sample", token)).ok, true);
  const original = first.view("workspace");
  const old = first.getAccess("workspace");
  await first.close();
  assert.equal(old.signal.aborted, true);
  const second = await f.start();
  assert.equal(second.view("workspace").phase, "checking");
  assert.throws(() => second.getAccess("workspace"));
  await second.refresh();
  assert.equal(second.view("workspace").hardAt, original.hardAt);
  assert.equal(second.view("workspace").softAt, original.softAt);
  assert.equal(second.view("workspace").phase, "active");
  const access = second.getAccess("workspace");
  f.offline(true);
  t.mock.timers.setTime(Date.now() + 16_000);
  await second.refresh();
  assert.equal(access.signal.aborted, true);
  assert.throws(() => second.getAccess("workspace"));
  assert.equal(second.view("workspace").phase, "paused");
  assert.throws(() => second.getAccess("workspace"), /access is paused/);
  f.offline(false);
  t.mock.timers.setTime(Date.now() + 2000);
  await second.refresh();
  assert.equal(second.view("workspace").phase, "active");
  assert.equal(second.view("workspace").hardAt, original.hardAt);
  f.offline(true);
  t.mock.timers.setTime(Date.now() + 16_000);
  await second.refresh();
  assert.equal(second.view("workspace").phase, "paused");
  f.offline(false);
  t.mock.timers.setTime(original.hardAt!);
  await second.refresh();
  assert.throws(() => second.getAccess("workspace"), /current Agent Vault approval/);
  assert.ok(!JSON.stringify([original, second.view("workspace"), f.notices]).includes(token));
});

test("renewal requires a new token and replacement closes the prior generation", async t => {
  const f = await fixture(t);
  const leases = await f.start();
  const firstToken = session();
  assert.equal((await leases.approve("workspace", "sample", firstToken)).ok, true);
  const first = leases.view("workspace");
  t.mock.timers.setTime(Date.now() + minute);
  assert.equal((await leases.approve("workspace", "sample", firstToken)).ok, false);
  assert.equal((await leases.approve("other", "sample", firstToken)).ok, false);
  assert.equal(leases.view("workspace").hardAt, first.hardAt);
  const access = leases.getAccess("workspace");
  assert.equal((await leases.approve("workspace", "sample", session())).ok, true);
  assert.equal(access.signal.aborted, true);
  assert.equal(leases.view("workspace").softAt! - first.softAt!, minute);
  access.finish();
});

test("refuses and revokes over-long and unlimited pasted sessions", async t => {
  const fixtureState = await fixture(t);
  const leases = await fixtureState.start();
  for (const expiry of [Date.now() + 7 * 60 * minute + 1, Infinity]) {
    const token = session();
    fixtureState.setExpiration(expiry);
    const result = await leases.approve("workspace", "sample", token);
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.message, /7 h maximum. Vault revoked it/);
    assert.equal(fixtureState.revoked.has(token), true);
    assert.deepEqual(await leases.approve("workspace", "sample", token), result);
    assert.throws(() => leases.getAccess("workspace"));
  }
});

test("preserves v0.1.0 leases admitted with a longer Vault lifetime", async t => {
  const fixtureState = await fixture(t);
  const journal = await Journal.open(fixtureState.directory);
  const now = Date.now();
  const token = session();
  const expiresAt = now + 8 * 60 * minute;
  const softAt = now + 5 * 60 * minute;
  const hardAt = now + 7 * 60 * minute;
  fixtureState.setExpiration(expiresAt);
  await journal.save({ version: 1, active: [{
    id: "42000000-0000-4000-8000-000000000001", workspaceId: "workspace", token,
    site: { vault: "https://vault.example.com", proxy: "http://127.0.0.1:17323" },
    services: [sampleService], expiresAt, softAt, hardAt, reminderAt: null, reminded: false,
  }], pending: [], notices: [] });
  const leases = await fixtureState.start();
  await leases.refresh();
  assert.equal(leases.view("workspace").phase, "active");
  assert.equal(leases.view("workspace").hardAt, hardAt);
  assert.equal(leases.view("workspace").expiresAt, expiresAt);
  assert.equal(fixtureState.revoked.has(token), false);
});

test("allows discovery precision loss without accepting an extended or different receipt", async t => {
  const f = await fixture(t);
  const leases = await f.start();
  const expiresAt = Date.now() + 10 * minute;
  const site = { vault: "https://vault.example.com", proxy: "http://127.0.0.1:17323" };
  f.setExpiration(expiresAt);
  f.setBundle("read");
  assert.equal((await leases.approve("workspace", "sample", session(), {
    site, bundle: "read", issuedExpiry: expiresAt + 286,
  })).ok, true);
  assert.equal(leases.view("workspace").expiresAt, expiresAt);
  for (const [bundle, issuedExpiry] of [["manage", expiresAt], ["read", expiresAt - 1]] as const) {
    const result = await leases.approve("workspace", "sample", session(), { site, bundle, issuedExpiry });
    assert.equal(result.ok, false);
    assert.equal(leases.view("workspace").bundle, "read");
  }
});

test("recovers a rejected minted session solely to retry revocation", async t => {
  const f = await fixture(t);
  const first = await f.start();
  const token = session();
  f.offline(true);
  await first.discardIssued("workspace", {
    vault: "https://vault.example.com", proxy: "http://127.0.0.1:17323",
  }, token, Infinity);
  assert.equal(first.view("workspace").pending, 1);
  await first.close();
  const second = await f.start();
  f.offline(false);
  await second.refresh();
  assert.throws(() => second.getAccess("workspace"));
  assert.equal(second.view("workspace").pending, 0);
  assert.ok(f.revoked.has(token));
});

test("work that outlives a handler uses the durable client when Paseo has one", async t => {
  const { start } = await fixture(t);
  const ended = () => { throw new Error("Caller-scoped context.paseo cannot be used after its handler returned"); };
  const refreshed: string[] = [];
  const leases = await start({
    agents: { list: async () => page() },
    workspaces: { ref: (id: string) => ({ refresh: async () => { refreshed.push(id); return { id, archivingAt: null }; } }) },
  } as unknown as Parameters<Leases["setPaseo"]>[0]);
  leases.setPaseo({ agents: { list: ended }, workspaces: { ref: ended } } as unknown as Parameters<Leases["setPaseo"]>[0]);
  assert.equal((await leases.approve("workspace", "sample", session())).ok, true);
  assert.deepEqual(refreshed, ["workspace"]);
  t.mock.timers.setTime(leases.view("workspace").softAt!);
  await leases.refresh();
  assert.throws(() => leases.getAccess("workspace"));
});

test("a failure the plugin did not expect stays generic for the panel and reaches the log", async t => {
  const state = await fixture(t);
  const log = t.mock.method(console, "error", () => undefined);
  const token = session();
  const leases = await state.start();
  state.setProxyCheck(async () => { throw new TypeError("proxy handshake broke for " + token); });
  const result = await leases.approve("workspace", "sample", token);
  assert.deepEqual(result, { ok: false,
    message: "The Vault action could not be completed. Check the connection and try again." });
  const lines = log.mock.calls.map(call => String(call.arguments[0]));
  assert.ok(lines.includes("[agent-vault] Vault action: TypeError: proxy handshake broke for [redacted]"));
  assert.ok(lines.every(line => !line.includes(token)));
});
