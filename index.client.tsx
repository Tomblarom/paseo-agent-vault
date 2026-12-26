import type { PluginClientContext } from "@getpaseo/plugin/client";
import { LeasePanel } from "./client/lease-panel";
import { VaultPreferences } from "./client/preferences";

export default function activate(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: "agent-vault", title: "Agent Vault", icon: "ShieldCheck",
    locations: ["workspace", "explorer"], Component: LeasePanel,
  });
  client.addCommandCenterItem({
    id: "open-vault", title: "Open Agent Vault", icon: "ShieldCheck", context: "workspace",
    onSelect: ({ workspaceLayout }) => { workspaceLayout.open({ panelId: "agent-vault" }); },
  });
  client.addSettingsScreen({
    id: "vault", title: "Connection", icon: "ShieldCheck", Component: VaultPreferences,
  });
  return () => {};
}
