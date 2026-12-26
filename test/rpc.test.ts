import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import activate from "../index.server";
import { approveLease } from "../shared/contracts";

test("approval RPC handles malformed input without reflecting credential-like values", async t => {
  const priorHome = process.env.PASEO_HOME;
  delete process.env.PASEO_HOME;
  t.after(() => { if (priorHome !== undefined) process.env.PASEO_HOME = priorHome; });
  type Handler = (input: unknown, context: { paseo: object }) => unknown;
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
