import type { PluginClientContext } from "@getpaseo/plugin/client";
import { LeasePanel, panelParams } from "./client/lease-panel";
import { VaultPreferences } from "./client/preferences";

export default function activate(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: "agent-vault", title: "Agent Vault", icon: "ShieldCheck",
    locations: ["workspace", "explorer"], params: panelParams, Component: LeasePanel,
  });
  client.addCommandCenterItem({
    id: "open-vault", title: "Open Agent Vault", icon: "ShieldCheck", context: "workspace",
    onSelect: ({ workspaceLayout }) => { workspaceLayout.open({ panelId: "agent-vault" }); },
  });
  client.addSettingsScreen({
    id: "vault", title: "Connection", icon: "ShieldCheck", Component: VaultPreferences,
  });
  const headers = new Map<string, () => void>();
  let closed = false;
  const addHeader = (workspaceId: string) => {
    if (closed || headers.has(workspaceId)) return;
    const registration = client.addHeaderButton({
      id: "open-vault", workspaceId,
      button: { title: "Open Agent Vault", icon: "ShieldCheck",
        behavior: { kind: "action", onPress: () => { client.workspaceLayout(workspaceId).open({ panelId: "agent-vault" }); } },
      },
    });
    headers.set(workspaceId, () => registration.remove());
  };
  const removeHeader = (workspaceId: string) => {
    headers.get(workspaceId)?.();
    headers.delete(workspaceId);
  };
  const stopUpdates = client.paseo.workspaces.subscribe(update => {
    if (update.kind === "upsert" && !update.workspace.archivingAt) addHeader(update.workspace.id);
    else removeHeader(update.kind === "upsert" ? update.workspace.id : update.id);
  });
  const listHeaders = async () => {
    let cursor: string | undefined;
    do {
      const page = await client.paseo.workspaces.list({ page: { limit: 100, cursor } });
      for (const workspace of page.entries) if (!workspace.archivingAt) addHeader(workspace.id);
      cursor = page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? undefined : undefined;
    } while (cursor && !closed);
  };
  void listHeaders().catch(() => undefined);

  const stopNotifications = client.onNotificationOpen(({ event, navigation }) => {
    const workspaceId = event.data?.workspaceId;
    if (typeof workspaceId !== "string") return;
    const requestId = typeof event.data?.requestId === "string" ? event.data.requestId : undefined;
    client.workspaceLayout(workspaceId).open({ panelId: "agent-vault", params: { notification: "opened", requestId } });
    navigation.openWorkspace({ workspaceId, focusHost: true });
  });
  return () => {
    closed = true;
    stopUpdates();
    stopNotifications();
    for (const remove of headers.values()) remove();
  };
}
