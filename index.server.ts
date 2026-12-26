import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { approveLease, extendLease, getLease, revokeLease, settings } from "./shared/contracts";
import { Leases } from "./server/leases";
import { httpCall, httpTarget, mcpCall, VaultError } from "./server/network";

const names = ["agent_vault_status", "agent_vault_http", "agent_vault_mcp"] as const;
const instruction = "Use Agent Vault tools for protected services. Start with agent_vault_status. " +
  "If access is refused or unavailable, briefly report the reason and continue with the work you can do. " +
  "Do not ask for a token in chat.";
const refusal = (text: string) => ({
  text: text + " Briefly report this and continue with the work you can do.",
  isError: true,
});

export default function activate(server: PluginServerContext) {
  const leases = new Leases(server.notifications);
  const preference = server.registerSettings(settings);
  const unwatch = preference.subscribe(state => leases.setConfig(state));
  void preference.read().then(state => leases.setConfig(state)).catch(() => undefined);
  const home = process.env.PASEO_HOME;
  if (home) leases.start(home);

  const status = defineAgentTool({
    name: names[0],
    description: "See Agent Vault status and available services. Optionally notify the user to request workspace approval.",
    input: z.object({ requestApproval: z.boolean().optional() }),
    execute({ requestApproval }, { agent, paseo }) {
      leases.setPaseo(paseo);
      if (!agent.workspaceId) return refusal("This agent has no workspace.");
      const view = leases.view(agent.workspaceId);
      if (requestApproval && view.phase !== "active" && view.phase !== "draining") {
        leases.request(agent.workspaceId);
        return refusal("Agent Vault approval is needed. A notice was requested.");
      }
      if (view.phase !== "active" && view.phase !== "draining") return refusal("Agent Vault access is " + view.phase + ".");
      return {
        text: "Approved services: " + view.services.join(", ").slice(0, 2048) +
          (view.services.join(", ").length > 2048 ? " [response truncated]" : ""),
      };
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
          if (input.body !== undefined && ["GET", "HEAD"].includes(input.method)) {
            return refusal("This HTTP method does not accept a request body.");
          }
          const target = httpTarget(service, input.path, input.host);
          const result = await httpCall(access.dispatcher, AbortSignal.any([signal, access.signal]), target, input.method, input.body);
          return result.ok ? { text: result.text } : refusal(result.text);
        } finally { access.finish(); }
      } catch (error) {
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
      if (JSON.stringify(input.arguments ?? {}).length > 32_768) return refusal("The MCP arguments are too large.");
      try {
        const access = leases.getAccess(agent.workspaceId);
        try {
          const service = access.lease.services.find(item => item.name === input.service && item.type === "mcp");
          if (!service?.url) return refusal("That MCP service is outside this approval.");
          if (input.tool && service.allowedTools && !service.allowedTools.includes(input.tool)) {
            return refusal("Vault does not allow that MCP tool.");
          }
          const result = await mcpCall(access.dispatcher, AbortSignal.any([signal, access.signal]), service.url,
            input.tool ? { name: input.tool, args: input.arguments ?? {} } : undefined);
          return result.ok ? { text: result.text } : refusal(result.text);
        } finally { access.finish(); }
      } catch (error) {
        return refusal(error instanceof VaultError ? error.message : "The protected MCP request failed, timed out or exceeded the transport limit.");
      }
    },
  });

  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    leases.setPaseo(paseo);
    if (!request.workspaceId || request.purpose !== "interactive") return;
    const tools = request.capabilities.tools
      ? [status, http, mcp].filter(tool => !request.capabilities.disabledTools.includes(tool.name)) : [];
    leases.noteDelivery(request.agentId, request.workspaceId, tools.length === names.length);
    if (!tools.length) return;
    return {
      ...request, tools: [...request.tools, ...tools],
      ...(request.capabilities.appendSystemPrompt
        ? { appendSystemPrompt: [...(request.appendSystemPrompt ?? []), instruction] } : {}),
    };
  });
  server.addHook("agent.close.after", async ({ agent }) => { leases.removeDelivery(agent.id); });
  server.addHook("agent.archive.after", async ({ agent }) => { leases.removeDelivery(agent.id); });
  server.addHook("workspace.archive.after", async ({ workspace }, { paseo }) => {
    leases.setPaseo(paseo);
    await leases.revoke(workspace.id);
  });
  server.handle(getLease, ({ workspaceId }, { paseo }) => {
    leases.setPaseo(paseo);
    return leases.view(workspaceId);
  });
  server.handle(approveLease, ({ workspaceId, revision, paste }, { paseo }) => {
    leases.setPaseo(paseo);
    return leases.approve(workspaceId, revision, paste);
  });
  server.handle(extendLease, ({ workspaceId, revision }, { paseo }) => {
    leases.setPaseo(paseo);
    return leases.extend(workspaceId, revision);
  });
  server.handle(revokeLease, ({ workspaceId }, { paseo }) => {
    leases.setPaseo(paseo);
    return leases.revoke(workspaceId);
  });
  return () => { unwatch(); leases.close(); };
}
