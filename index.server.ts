import { defineAgentTool, type PluginHandlerContext, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  approvalInput, approveLease, bundleName, cancelDevice, createLock, getDevice, getLease, getLock, revokeLease,
  settings, startDevice, testConnection,
} from "./shared/contracts";
import { Isolation } from "./server/isolation";
import { Leases } from "./server/leases";
import { DeviceApprovals } from "./server/device";
import { httpCall, httpTarget, logUnexpected, mcpCall, redact, VaultError } from "./server/network";

const names = ["agent_vault_status", "agent_vault_http", "agent_vault_mcp"] as const;
const instruction = "Use Agent Vault tools for protected services. Start with agent_vault_status. " +
  "If access is refused or unavailable, briefly report the reason and continue with the work you can do. " +
  "Do not ask for a token in chat.";
const refusal = (text: string) => ({
  text: text + " Briefly report this and continue with the work you can do.",
  isError: true,
});
// Having no access yet is a normal answer, not a failed tool call.
const noAccess = (state: string) => ({
  text: "No Agent Vault access yet: " + state +
    " Only the user can approve it. Briefly report this and continue with the work you can do.",
});
const waiting = ["starting", "ready", "checking"];

// Paseo 0.23.0 ends a handler's own client when the handler returns. Work that outlives it, such
// as finishing a passkey approval, needs server.paseo, which 0.22.4 does not have.
const durablePaseo = (server: PluginServerContext) =>
  (server as PluginServerContext & { paseo?: PluginHandlerContext["paseo"] }).paseo;

export default function activate(server: PluginServerContext) {
  const isolation = new Isolation();
  const leases = new Leases(server.notifications, () => isolation.state, undefined, durablePaseo(server));
  const devices = new DeviceApprovals(leases);
  const preference = server.registerSettings(settings);
  // Paseo 0.22.4's plugin subprocess inherits PASEO_HOME. The documented
  // server.dataDir API was not yet released. Preserve the v0.1.0 journal path.
  const home = process.env.PASEO_HOME;
  const apply = (state: Awaited<ReturnType<typeof preference.read>>) => {
    leases.setConfig(state);
    devices.update(state);
    void isolation.configure(state.status === "ready" && state.values.bubblewrap, home);
  };
  let observed = false;
  const unwatch = preference.subscribe(state => { observed = true; apply(state); });
  void preference.read().then(state => { if (!observed) apply(state); }).catch(() => undefined);
  if (home) void leases.start(home);

  const status = defineAgentTool({
    name: names[0],
    description: "See Agent Vault status and available services. Optionally notify the user to request workspace approval.",
    input: z.object({
      requestApproval: z.boolean().optional(),
      bundle: bundleName.optional().describe("Requested access bundle from those allowed by the administrator."),
      reason: z.string().max(180).optional().describe("Short reason for the person approving. Never include a credential."),
    }),
    async execute({ requestApproval, bundle, reason }, { agent, paseo }) {
      leases.setPaseo(paseo);
      if (!agent.workspaceId) return refusal("This agent has no workspace.");
      const view = leases.view(agent.workspaceId);
      if (view.phase === "paused") return refusal("Agent Vault access is paused until Vault can verify the existing approval.");
      if (view.phase === "unavailable") return refusal("Agent Vault access is unavailable.");
      const granted = view.phase === "active" || view.phase === "draining";
      const blocked = async () => ["mismatch", "unavailable"].includes((await devices.lockStatus()).status);
      const lockRefusal = () => refusal("Agent Vault is blocked: its settings do not match the lock or the lock cannot be read.");
      if (requestApproval || bundle) {
        const workspace = await paseo.workspaces.ref(agent.workspaceId).refresh().catch(() => undefined);
        if (!workspace || workspace.archivingAt) return refusal("This workspace is unavailable.");
        const device = await devices.start(agent.workspaceId, bundle, reason, true);
        if (device.status === "disabled") {
          leases.request(agent.workspaceId);
          if (!granted && await blocked()) return lockRefusal();
        } else if (!waiting.includes(device.status)) {
          return refusal(device.message ?? "The approval request did not start.");
        }
        if (granted) {
          return { text: "A renewal request is waiting for the user. Your current access is unchanged and ends as before." };
        }
        return noAccess(device.status === "disabled" ? "a notice was requested so the user can approve it in the Agent Vault panel."
          : device.message ? "an approval request is already open and waiting for the user."
          : "an approval request is waiting for the user.");
      }
      if (!granted) {
        if (view.phase === "checking") return noAccess("an approval is still being verified.");
        if (view.phase === "revoking") return noAccess("the previous approval is being revoked.");
        return await blocked() ? lockRefusal() : noAccess("nothing is approved for this workspace.");
      }
      try {
        const access = leases.getAccess(agent.workspaceId);
        try {
          const services = access.lease.services.map(service => service.type === "http"
            ? service.name + " (HTTP: " + service.hosts.join(", ") + ")"
            : service.name + " (MCP)").join("; ");
          return { text: "Approved services: " + redact(services, access.lease.token).slice(0, 2048) +
            (services.length > 2048 ? " [response truncated]" : "") };
        } finally { access.finish(); }
      } catch (error) {
        logUnexpected("status tool", error);
        return refusal(error instanceof VaultError ? error.message : "Agent Vault access is unavailable.");
      }
    },
  });

  const http = defineAgentTool({
    name: names[1],
    description: "Send an HTTPS request to an approved Agent Vault HTTP service. Use its name and a relative path.",
    input: z.object({
      service: z.string().max(256), path: z.string().max(4096), host: z.string().max(256).optional(),
      method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]).default("GET"),
      body: z.string().max(32_768).optional(),
    }),
    async execute(input, { agent, signal }) {
      if (!agent.workspaceId) return refusal("This agent has no workspace.");
      try {
        const access = leases.getAccess(agent.workspaceId);
        try {
          const service = access.lease.services.find(item => item.name === input.service && item.type === "http");
          if (!service) return refusal("That HTTP service is outside this approval.");
          if (service.allowedMethods && !service.allowedMethods.includes(input.method)) {
            return refusal("Vault does not allow that HTTP method.");
          }
          if (input.body !== undefined && Buffer.byteLength(input.body) > 32_768) {
            return refusal("The HTTP body is too large.");
          }
          if (input.body !== undefined && ["GET", "HEAD"].includes(input.method)) {
            return refusal("This HTTP method does not accept a request body.");
          }
          const target = httpTarget(service, input.path, input.host);
          const result = await httpCall(access.dispatcher, AbortSignal.any([signal, access.signal]), target, input.method, input.body, access.lease.token);
          return result.ok ? { text: result.text } : refusal(result.text);
        } finally { access.finish(); }
      } catch (error) {
        logUnexpected("HTTP tool", error);
        return refusal(error instanceof VaultError ? error.message : "The protected HTTP request failed or timed out.");
      }
    },
  });

  const mcp = defineAgentTool({
    name: names[2],
    description: "List tools or call a named tool on an approved Agent Vault MCP service.",
    input: z.object({
      service: z.string().max(256),
      tool: z.string().max(256).optional(),
      arguments: z.record(z.string(), z.json()).optional(),
    }),
    async execute(input, { agent, signal }) {
      if (!agent.workspaceId) return refusal("This agent has no workspace.");
      if (Buffer.byteLength(JSON.stringify(input.arguments ?? {})) > 32_768) return refusal("The MCP arguments are too large.");
      try {
        const access = leases.getAccess(agent.workspaceId);
        try {
          const service = access.lease.services.find(item => item.name === input.service && item.type === "mcp");
          if (!service?.url) return refusal("That MCP service is outside this approval.");
          if (input.tool && service.allowedTools && !service.allowedTools.includes(input.tool)) {
            return refusal("Vault does not allow that MCP tool.");
          }
          const callSignal = AbortSignal.any([signal, access.signal]);
          const result = await mcpCall(access.dispatcher, callSignal, service.url,
            input.tool ? { name: input.tool, args: input.arguments ?? {} } : undefined,
            service.allowedTools, access.lease.token);
          callSignal.throwIfAborted();
          return result.ok ? { text: result.text } : refusal(result.text);
        } finally { access.finish(); }
      } catch (error) {
        logUnexpected("MCP tool", error);
        return refusal(error instanceof VaultError ? error.message : "The protected MCP request failed, timed out or exceeded the transport limit.");
      }
    },
  });

  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    leases.setPaseo(paseo);
    leases.noteActivity();
    if (!request.workspaceId) return;
    const wrap = isolation.forLaunch(request.workspaceId, request.wrap);
    if (request.purpose !== "interactive" && !request.background) return wrap ? { ...request, wrap } : undefined;
    const tools = request.capabilities.tools
      ? [status, http, mcp].filter(tool => !request.capabilities.disabledTools.includes(tool.name)) : [];
    leases.noteDelivery(request.agentId, request.workspaceId, tools.length === names.length);
    if (!tools.length) return wrap ? { ...request, wrap } : undefined;
    return {
      ...request, tools: [...request.tools, ...tools], ...(wrap ? { wrap } : {}),
      ...(request.capabilities.appendSystemPrompt
        ? { appendSystemPrompt: [...(request.appendSystemPrompt ?? []), instruction] } : {}),
    };
  });
  server.addHook("terminal.create.before", async ({ request }) => {
    const wrap = isolation.forLaunch(request.workspaceId, request.wrap);
    return wrap ? { ...request, wrap } : undefined;
  });
  server.addHook("command.run.before", async ({ request }) => {
    const wrap = isolation.forLaunch(request.workspaceId, request.wrap);
    return wrap ? { ...request, wrap } : undefined;
  });
  server.addHook("agent.turn.before", async () => { leases.noteActivity(); });
  server.addHook("agent.turn.after", async () => { leases.noteActivity(); });
  server.addHook("agent.close.after", async ({ agent }) => { leases.removeDelivery(agent.id); });
  server.addHook("agent.archive.after", async ({ agent }) => { leases.removeDelivery(agent.id); });
  server.addHook("workspace.archive.after", async ({ workspace }, { paseo }) => {
    leases.setPaseo(paseo);
    devices.cancel(workspace.id);
    await leases.revoke(workspace.id);
  });
  server.handle(getLease, ({ workspaceId }, { paseo }) => {
    leases.setPaseo(paseo);
    return leases.view(workspaceId);
  });
  server.handle(approveLease, async (input, { paseo }) => {
    const parsed = approvalInput.safeParse(input);
    if (!parsed.success) return { ok: false as const, message: "Invalid Agent Vault approval request." };
    const { workspaceId, revision, paste } = parsed.data;
    leases.setPaseo(paseo);
    if (["starting", "ready", "checking"].includes(devices.view(workspaceId).status)) {
      return { ok: false as const, message: "Cancel the pending passkey request before using a session token." };
    }
    return leases.approve(workspaceId, revision, paste, { site: () => devices.pasteSite() });
  });
  server.handle(revokeLease, ({ workspaceId }, { paseo }) => {
    leases.setPaseo(paseo);
    devices.cancel(workspaceId);
    return leases.revoke(workspaceId);
  });
  server.handle(getDevice, ({ workspaceId }) => devices.view(workspaceId));
  server.handle(startDevice, async ({ workspaceId, bundle, ifIdle }, { paseo }) => {
    leases.setPaseo(paseo);
    const workspace = await paseo.workspaces.ref(workspaceId).refresh().catch(() => undefined);
    return workspace && !workspace.archivingAt ? devices.start(workspaceId, bundle, undefined, false, ifIdle) : devices.view(workspaceId);
  });
  server.handle(cancelDevice, ({ workspaceId, requestId }) => devices.cancel(workspaceId, requestId));
  server.handle(testConnection, () => devices.test());
  server.handle(getLock, () => devices.lockStatus());
  server.handle(createLock, ({ revision }) => devices.lock(revision));
  return async () => { unwatch(); await devices.close(); await leases.close(); };
}
