import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import activate from "../index.server";
import { DeviceApprovals } from "../server/device";
import { Leases } from "../server/leases";
import { VaultError } from "../server/network";
import type { DeviceView, LeaseView, LockView } from "../shared/contracts";

type Result = { text: string; isError?: boolean };
type Tool = { name: string; execute(input: object, context: object): Promise<Result> };

async function tools(t: TestContext) {
  const priorHome = process.env.PASEO_HOME;
  delete process.env.PASEO_HOME;
  t.after(() => { if (priorHome !== undefined) process.env.PASEO_HOME = priorHome; });
  const state = {
    phase: "unapproved" as LeaseView["phase"],
    lock: "locked" as LockView["status"],
    device: { status: "ready", message: null } as Pick<DeviceView, "status" | "message">,
    notices: 0,
  };
  t.mock.method(Leases.prototype, "view", () => ({ phase: state.phase }) as LeaseView);
  t.mock.method(Leases.prototype, "request", () => { state.notices++; });
  t.mock.method(Leases.prototype, "getAccess", () => { throw new VaultError("This workspace needs a current Agent Vault approval."); });
  t.mock.method(DeviceApprovals.prototype, "start", async () => state.device as DeviceView);
  t.mock.method(DeviceApprovals.prototype, "lockStatus", async () => ({ status: state.lock, revision: null }));
  const hooks = new Map<string, (event: object, context: object) => Promise<{ tools: Tool[] }>>();
  const server = {
    addHook(name: string, hook: (event: object, context: object) => Promise<{ tools: Tool[] }>) { hooks.set(name, hook); },
    registerSettings() {
      return { subscribe: () => () => undefined, read: async () => ({ status: "invalid" }) };
    },
    handle() {},
  } as unknown as PluginServerContext;
  const cleanup = activate(server);
  t.after(() => { if (typeof cleanup === "function") return cleanup(); });
  const paseo = { workspaces: { ref: () => ({ refresh: async () => ({ archivingAt: null }) }) } };
  const opened = await hooks.get("agent.open.before")!({ request: {
    agentId: "agent", workspaceId: "workspace", purpose: "interactive", tools: [],
    capabilities: { tools: true, disabledTools: [] },
  } }, { paseo });
  const run = (name: string, input: object, workspaceId: string | null = "workspace") => opened.tools
    .find(tool => tool.name === name)!.execute(input, { agent: { workspaceId }, paseo, signal: new AbortController().signal });
  return { state, status: (input: object = {}, workspaceId?: string | null) => run("agent_vault_status", input, workspaceId), run };
}

test("the status tool answers missing access and a pending request as normal results", async t => {
  const { state, status } = await tools(t);
  const normal = async (input: object, expected: RegExp) => {
    const result = await status(input);
    assert.ok(!result.isError, result.text);
    assert.match(result.text, expected);
  };
  const noAccess = /^No Agent Vault access yet: .*Only the user can approve it\..*continue with the work you can do\.$/;
  await normal({}, noAccess);
  for (const phase of ["checking", "revoking"] as const) {
    state.phase = phase;
    await normal({}, noAccess);
  }
  state.phase = "unapproved";
  for (const device of [
    { status: "starting", message: null }, { status: "ready", message: null },
    { status: "checking", message: "An approval request is already open for this workspace." },
    { status: "disabled", message: null },
  ] as const) {
    state.device = device;
    await normal({ requestApproval: true }, noAccess);
  }
  assert.equal(state.notices, 1);
  state.phase = "active";
  state.device = { status: "ready", message: null };
  await normal({ requestApproval: true }, /current access is unchanged/);
});

test("the status tool and protected calls keep real failures and refusals as errors", async t => {
  const { state, status, run } = await tools(t);
  const failed = async (result: Promise<Result>) => assert.equal((await result).isError, true, (await result).text);
  await failed(status({}, null));
  for (const phase of ["paused", "unavailable"] as const) {
    state.phase = phase;
    await failed(status());
    await failed(status({ requestApproval: true }));
  }
  state.phase = "unapproved";
  for (const device of [
    { status: "error", message: "The passkey request could not start." },
    { status: "blocked", message: "That access bundle is not allowed in Agent Vault." },
    { status: "idle", message: null },
  ] as const) {
    state.device = device;
    await failed(status({ requestApproval: true }));
  }
  for (const lock of ["mismatch", "unavailable"] as const) {
    state.lock = lock;
    await failed(status());
    state.device = { status: "disabled", message: null };
    await failed(status({ requestApproval: true }));
  }
  state.phase = "active";
  await failed(status());
  for (const phase of ["unapproved", "checking", "active"] as const) {
    state.phase = phase;
    await failed(run("agent_vault_http", { service: "billing-api", path: "/", method: "GET" }));
    await failed(run("agent_vault_mcp", { service: "support-mcp" }));
  }
});
