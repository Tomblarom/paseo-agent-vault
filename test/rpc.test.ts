import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import activate from "../index.server";
import { approveLease, createLock, getLock, settings } from "../shared/contracts";

type Handler = (input: unknown, context: { paseo: object }) => unknown;

test("approval RPC handles malformed input without reflecting credential-like values", async t => {
  const priorHome = process.env.PASEO_HOME;
  delete process.env.PASEO_HOME;
  t.after(() => { if (priorHome !== undefined) process.env.PASEO_HOME = priorHome; });
  const handlers = new Map<string, Handler>();
  const server = {
    addHook() {},
    registerSettings() {
      return { subscribe: () => () => undefined, read: async () => ({ status: "invalid" }) };
    },
    handle(contract: { name: string }, handler: Handler) { handlers.set(contract.name, handler); },
  } as unknown as PluginServerContext;
  const messages = [t.mock.method(console, "log"), t.mock.method(console, "error"), t.mock.method(console, "warn")];
  const cleanup = activate(server);
  t.after(() => { if (typeof cleanup === "function") return cleanup(); });
  const marker = ["agv", randomBytes(24).toString("hex")].join("_");
  for (const paste of [{ [marker]: 1 }, marker.repeat(200)]) {
    const input = { workspaceId: "workspace", revision: "sample", paste };
    const accepted = approveLease.input.safeParse(input);
    assert.ok(accepted.success, "host-side parsing must leave validation to the handler");
    const result = await handlers.get(approveLease.name)!(accepted.data, { paseo: {} });
    assert.ok(!JSON.stringify(result).includes(marker));
    assert.deepEqual(result, { ok: false, message: "Invalid Agent Vault approval request." });
  }
  assert.ok(messages.every(mock => mock.mock.callCount() === 0));
});

test("the lock RPC requires the reviewed revision and cannot replace or remove existing pins", async () => {
  const priorHome = process.env.PASEO_HOME;
  const home = await mkdtemp(join(tmpdir(), "vault-lock-rpc-"));
  process.env.PASEO_HOME = home;
  const handlers = new Map<string, Handler>();
  const saved = settings.schema.parse({ vaultUrl: "https://vault.example.com", proxyAddress: "127.0.0.1:17323" });
  let update: (state: object) => void = () => undefined;
  const server = {
    addHook() {},
    registerSettings() {
      return {
        subscribe: (callback: typeof update) => { update = callback; return () => undefined; },
        read: async () => ({ status: "ready", revision: "upgrade", values: saved }),
      };
    },
    handle(contract: { name: string }, handler: Handler) { handlers.set(contract.name, handler); },
  } as unknown as PluginServerContext;
  const cleanup = activate(server);
  const query = () => handlers.get(getLock.name)!({}, { paseo: {} }) as Promise<{ status: string }>;
  const lock = (revision: string) => handlers.get(createLock.name)!({ revision }, { paseo: {} }) as Promise<{ status: string }>;
  const target = join(home, "plugin-data", "agent-vault", "approval.json");
  try {
    for (let attempt = 0; attempt < 50 && (await query()).status !== "unlocked"; attempt++) await sleep(20);
    assert.equal((await query()).status, "unlocked");
    assert.equal((await lock("outdated")).status, "unlocked");
    assert.ok(!createLock.input.safeParse({ revision: "upgrade", delete: true }).success);
    assert.ok(!createLock.input.safeParse({ revision: "upgrade", vaultUrl: "https://other.example.com" }).success);
    assert.equal((await lock("upgrade")).status, "locked");
    const original = await readFile(target, "utf8");
    assert.equal((await stat(target)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(original).issuer, "");
    update({ status: "ready", revision: "edited", values: { ...saved, vaultUrl: "https://other.example.com" } });
    assert.equal((await query()).status, "mismatch");
    assert.equal((await lock("edited")).status, "mismatch");
    assert.equal(await readFile(target, "utf8"), original);
    assert.equal([...handlers.keys()].some(name => /unlock|delete-lock/.test(name)), false);
    await writeFile(target, "invalid");
    assert.equal((await lock("edited")).status, "unavailable");
    assert.equal(await readFile(target, "utf8"), "invalid");
  } finally {
    if (typeof cleanup === "function") await cleanup();
    if (priorHome === undefined) delete process.env.PASEO_HOME;
    else process.env.PASEO_HOME = priorHome;
    await rm(home, { recursive: true });
  }
});
