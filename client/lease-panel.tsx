import { useRpc, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { approveLease, getLease, revokeLease, type LeaseResult } from "../shared/contracts";

const labels = {
  unapproved: "Approval needed", checking: "Checking session", paused: "Access paused", active: "Approved",
  draining: "Waiting for work to finish", revoking: "Access withdrawn", unavailable: "Vault storage unavailable",
};

function remaining(deadline: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  if (seconds < 60) return seconds + " sec";
  const minutes = Math.ceil(seconds / 60);
  return duration(minutes);
}

function duration(minutes: number): string {
  if (minutes < 60) return minutes + " min";
  const hours = Math.floor(minutes / 60) + " h";
  return minutes % 60 === 0 ? hours : hours + " " + minutes % 60 + " min";
}

export function LeasePanel({ workspaceId, host, theme, layout }: PluginWorkspacePanelProps) {
  const status = useRpc(getLease);
  const approve = useRpc(approveLease);
  const revoke = useRpc(revokeLease);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [hasPaste, setHasPaste] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const token = useRef("");
  const input = useRef<TextInput>(null);
  const query = useQuery({
    queryKey: ["agent-vault", "lease", host.id, workspaceId],
    queryFn: () => status({ workspaceId }),
    refetchInterval: 1000,
    retry: false,
  });
  const state = query.data;
  const now = Date.now();
  const color = theme.colors.foreground;
  const card = { backgroundColor: theme.colors.surface1, borderRadius: 12, padding: 16, gap: 8 };
  const button = (label: string, handler: () => void, disabled = false) => (
    <Pressable key={label} accessibilityRole="button" disabled={disabled || busy} onPress={handler}
      style={{ borderRadius: 8, paddingVertical: 10, paddingHorizontal: 14,
        backgroundColor: theme.colors.accent, opacity: disabled || busy ? 0.55 : 1 }}>
      <Text style={{ color: theme.colors.accentForeground, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );

  const run = async (action: () => Promise<LeaseResult>) => {
    setBusy(true);
    setMessage("");
    try {
      const result = await action();
      if (!result.ok) setMessage(result.message);
      await query.refetch();
    } catch {
      setMessage("The Agent Vault action did not complete.");
    } finally { setBusy(false); }
  };

  const submit = () => {
    if (!state?.revision) return;
    const paste = token.current;
    token.current = "";
    input.current?.clear();
    setHasPaste(false);
    void run(() => approve({ workspaceId, revision: state.revision!, paste }));
  };

  return (
    <ScrollView testID="agent-vault-panel" style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 22, gap: 12, width: "100%", maxWidth: 720 }}>
      <Text style={{ color, fontSize: 22, fontWeight: "700" }}>Agent Vault</Text>
      {!state && <Text style={{ color }}>{query.isError ? "Agent Vault is unavailable." : "Reading workspace access…"}</Text>}
      {state && <>
        <View style={card}>
          <Text style={{ color, fontSize: 17, fontWeight: "700" }}>{labels[state.phase]}</Text>
          {state.phase === "paused" && <Text style={{ color }}>Vault could not verify this approval. Access can resume before the hard cutoff.</Text>}
          {state.softAt !== null && <Text style={{ color }}>Approval window · {remaining(state.softAt, now)} remaining</Text>}
          {state.hardAt !== null && <Text style={{ color }}>Hard cutoff · {remaining(state.hardAt, now)} remaining</Text>}
          {state.expiresAt !== null && <Text style={{ color }}>
            Vault session expires · {new Date(state.expiresAt).toLocaleString()}
          </Text>}
          {state.expiresAt !== null && state.softAt !== null && state.expiresAt > state.softAt &&
            <Text style={{ color }}>The Vault session outlasts the local approval window.</Text>}
          {state.leaseOrigin && <Text style={{ color }}>Approved Vault · {state.leaseOrigin} via {state.leaseProxy}</Text>}
          {state.services.length > 0 && <Text style={{ color }}>{state.services.join(" · ")}</Text>}
          {state.pending > 0 && <Text style={{ color }}>Vault revocation pending · {state.pending}</Text>}
          {(state.toolDelivery === "unavailable" || state.toolDelivery === "mixed") &&
            <Text style={{ color }}>Some agents cannot receive Agent Vault tools. Enable Paseo agent tool injection and check provider support and tool policy.</Text>}
          {state.isolation === "available" && <Text style={{ color }}>Bubblewrap is enabled for subsequent workspace launches.</Text>}
          {state.isolation === "unavailable" && <Text style={{ color }}>Bubblewrap could not start. The journal is visible to same-user host processes.</Text>}
          {state.toolDelivery === "unknown" && state.phase === "active" &&
            <Text style={{ color }}>Open an agent in this workspace to use the approved services.</Text>}
          {state.softAt !== null && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {confirmRevoke
              ? button("Confirm revoke", () => { setConfirmRevoke(false); void run(() => revoke({ workspaceId })); })
              : button("Revoke", () => setConfirmRevoke(true))}
            {confirmRevoke && button("Cancel", () => setConfirmRevoke(false))}
          </View>}
        </View>
        <View style={card}>
          <Text style={{ color, fontSize: 17, fontWeight: "700" }}>Approve a Vault session</Text>
          <Text style={{ color }}>{state.vaultOrigin ? "Vault · " + state.vaultOrigin : "Set the Vault URL in plugin settings."}</Text>
          <Text style={{ color }}>{state.proxyOrigin ? "Proxy · " + state.proxyOrigin : "Set the proxy address in plugin settings."}</Text>
          <Text style={{ color }}>Window · {duration(state.approvalMinutes)} · Grace · {duration(state.graceMinutes)}</Text>
          <Text style={{ color }}>Paste a fresh session token or the command copied from Vault to approve or renew access.</Text>
          <TextInput ref={input} accessibilityLabel="Session token or copied command"
            secureTextEntry autoCorrect={false} autoCapitalize="none" maxLength={8192}
            placeholder="Session token or copied command"
            placeholderTextColor={color}
            editable={Boolean(state.vaultOrigin && state.proxyOrigin && !busy)}
            onChangeText={value => { token.current = value; setHasPaste(value.trim().length > 0); }}
            style={{ color, padding: 10, borderWidth: 1, borderColor: theme.colors.accent, borderRadius: 8 }} />
          <View style={{ alignItems: "flex-start" }}>
            {button(state.softAt === null ? "Approve session" : "Replace session", submit,
              !hasPaste || !state.revision || !state.vaultOrigin || !state.proxyOrigin)}
          </View>
        </View>
      </>}
      {message && <Text accessibilityLiveRegion="polite" style={{ color }}>{message}</Text>}
    </ScrollView>
  );
}
