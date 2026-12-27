import { openExternalUrl, useRpc, useTranslation, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { approveLease, cancelDevice, getDevice, getLease, getLock, revokeLease, startDevice, type LeaseResult } from "../shared/contracts";
import { formatDuration } from "../shared/duration";
import { messages } from "./messages";
import { canPasteFromClipboard, pasteFromClipboard } from "./web";

const labels = {
  unapproved: "approval", checking: "checking", paused: "paused", active: "approved",
  draining: "draining", revoking: "revoked", unavailable: "unavailable",
} as const;

function remaining(deadline: number): string {
  const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return seconds < 60 ? seconds + " s" : formatDuration(Math.ceil(seconds / 60));
}

export const panelParams = z.object({ notification: z.string().optional(), requestId: z.string().optional() });

export function LeasePanel({ workspaceId, host, theme, layout, params, revision }: PluginWorkspacePanelProps<z.output<typeof panelParams>>) {
  const { t } = useTranslation(messages);
  const status = useRpc(getLease);
  const getApproval = useRpc(getDevice);
  const getTrust = useRpc(getLock);
  const start = useRpc(startDevice);
  const cancel = useRpc(cancelDevice);
  const approve = useRpc(approveLease);
  const revoke = useRpc(revokeLease);
  const [message, setMessage] = useState("");
  const [autoStarting, setAutoStarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hasPaste, setHasPaste] = useState(false);
  const [clipboardReady, setClipboardReady] = useState(false);
  const [showPaste, setShowPaste] = useState(false);
  const [selectedBundle, setSelectedBundle] = useState<string>();
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [manualRevision, setManualRevision] = useState<number>();
  const token = useRef("");
  const submitting = useRef(false);
  const prepared = useRef<string | undefined>(undefined);
  const input = useRef<TextInput>(null);
  const query = useQuery({
    queryKey: ["agent-vault", "lease", host.id, workspaceId],
    queryFn: () => status({ workspaceId }),
    refetchInterval: 1000, retry: false,
  });
  const approval = useQuery({
    queryKey: ["agent-vault", "device", host.id, workspaceId],
    queryFn: () => getApproval({ workspaceId }),
    refetchInterval: 1000, retry: false,
  });
  const trust = useQuery({ queryKey: ["agent-vault", "panel-lock", host.id],
    queryFn: () => getTrust({}), refetchInterval: 3000, retry: false });
  const state = query.data;
  const device = approval.data;
  const color = theme.colors.foreground;
  const card = { backgroundColor: theme.colors.surface1, borderRadius: 12, padding: 16, gap: 8 };
  const button = (label: string, handler: () => void, disabled = false, secondary = false) => (
    <Pressable key={label} accessibilityRole="button" disabled={disabled || busy} onPress={handler}
      style={{ borderRadius: 8, minHeight: 44, justifyContent: "center", paddingVertical: 11, paddingHorizontal: 14,
        backgroundColor: secondary ? theme.colors.surface0 : theme.colors.accent, opacity: disabled || busy ? 0.55 : 1 }}>
      <Text style={{ color: secondary ? color : theme.colors.accentForeground, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );

  const run = async (action: () => Promise<LeaseResult>) => {
    setBusy(true);
    setMessage("");
    try {
      const result = await action();
      if (!result.ok) setMessage(result.message);
      await Promise.all([query.refetch(), approval.refetch()]);
    } catch { setMessage(t("actionFailed")); }
    finally { setBusy(false); }
  };

  const clearPaste = () => {
    token.current = "";
    input.current?.clear();
    setHasPaste(false);
    setClipboardReady(false);
  };

  const submit = () => {
    if (!state?.revision || submitting.current || !token.current.trim()) return;
    submitting.current = true;
    const paste = token.current;
    clearPaste();
    void run(() => approve({ workspaceId, revision: state.revision!, paste })).finally(() => { submitting.current = false; });
  };

  const clipboard = async () => {
    try {
      const value = await pasteFromClipboard();
      if (!value?.trim() || value.length > 8192) throw new Error();
      clearPaste();
      token.current = value;
      setHasPaste(true);
      setClipboardReady(true);
      setMessage("");
    } catch {
      input.current?.focus();
      setMessage(t("pasteUnavailable"));
    }
  };

  const open = (url: string) => {
    setMessage("");
    void openExternalUrl(url).catch(() => setMessage(t("openFailed")));
  };
  const manageRequest = (operation: "start" | "cancel") => {
    if (operation === "start") setManualRevision(revision);
    prepared.current = host.id + ":" + workspaceId;
    setMessage("");
    void (operation === "start" ? start({ workspaceId,
      bundle: device?.choices.includes(selectedBundle ?? "") ? selectedBundle : undefined })
      : device?.requestId ? cancel({ workspaceId, requestId: device.requestId }) : Promise.resolve(device)).then(result => {
      if (result?.message) setMessage(result.message);
      return approval.refetch();
    }).catch(() => setMessage(t("actionFailed")));
  };
  const pending = device && ["starting", "ready", "checking"].includes(device.status);
  const lockState = trust.data?.status;
  const canPaste = Boolean(state?.vaultOrigin && state.proxyOrigin && state.revision && !pending && lockState === "locked");
  useEffect(() => {
    const key = host.id + ":" + workspaceId;
    if (params.notification || prepared.current === key || showPaste || lockState !== "locked" ||
        state?.phase !== "unapproved" || device?.status !== "idle" || device.bundle) return;
    prepared.current = key;
    setAutoStarting(true);
    void start({ workspaceId, ifIdle: true }).then(result => {
      if (result.message) setMessage(result.message);
      return approval.refetch();
    })
      .catch(() => setMessage(t("actionFailed"))).finally(() => setAutoStarting(false));
  }, [host.id, workspaceId, params.notification, lockState, state?.phase, device?.status, device?.bundle, showPaste, start, approval, t]);

  const staleNotice = Boolean(params.requestId && device && params.requestId !== device.requestId && manualRevision !== revision);

  return (
    <ScrollView testID="agent-vault-panel" style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 22, gap: 12, width: "100%", maxWidth: 720 }}>
      <Text style={{ color, fontSize: 22, fontWeight: "700" }}>Agent Vault</Text>
      {!state && <Text style={{ color }}>{query.isError ? t("unavailable") : t("loading")}</Text>}
      {state && <>
        {(lockState === "unlocked" || lockState === "mismatch" || lockState === "unavailable") &&
          <Text accessibilityRole="alert" style={{ color, fontWeight: "700" }}>
            {t(lockState === "unlocked" ? "lockInSettings" : lockState === "mismatch" ? "lockMismatch" : "lockUnavailable")}
          </Text>}
        <View style={card}>
          <Text style={{ color, fontSize: 17, fontWeight: "700" }}>{t(labels[state.phase])}</Text>
          {state.bundle && <Text style={{ color }}>{t("bundle", { bundle: state.bundle })}</Text>}
          {state.softAt !== null && <Text style={{ color, fontSize: 22 }}>{t("remaining", { time: remaining(state.softAt) })}</Text>}
          {state.hardAt !== null && <Text style={{ color }}>{t("cutoff", { time: remaining(state.hardAt) })}</Text>}
          {state.expiresAt !== null && state.hardAt !== null && state.expiresAt > state.hardAt &&
            <Text style={{ color }}>{t("longerVaultLease", { time: new Date(state.expiresAt).toLocaleString() })}</Text>}
          {state.leaseOrigin && state.leaseProxy &&
            (state.leaseOrigin !== state.vaultOrigin || state.leaseProxy !== state.proxyOrigin) &&
            <Text style={{ color }}>{t("destination", { vault: state.leaseOrigin, proxy: state.leaseProxy })}</Text>}
          {state.phase === "paused" && <Text style={{ color }}>{t("pausedDetail")}</Text>}
          {state.services.length > 0 && <Text style={{ color }}>{state.services.join(" · ")}</Text>}
          {state.pending > 0 && <Text style={{ color }}>{t("pendingRevoke", { count: state.pending })}</Text>}
          {(state.toolDelivery === "unavailable" || state.toolDelivery === "mixed") &&
            <Text style={{ color }}>{t("delivery")}</Text>}
          {state.softAt !== null && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {confirmRevoke
              ? button(t("confirmRevoke"), () => { setConfirmRevoke(false); void run(() => revoke({ workspaceId })); })
              : button(t("revoke"), () => setConfirmRevoke(true))}
            {confirmRevoke && button(t("cancel"), () => setConfirmRevoke(false), false, true)}
          </View>}
        </View>
        {device && device.status !== "disabled" && <View style={card}>
          {device.bundle && <Text style={{ color, fontSize: 18, fontWeight: "700" }}>
            {t("bundle", { bundle: device.bundle })}
          </Text>}
          {device.approvalMinutes !== null && device.graceMinutes !== null && <Text style={{ color }}>
            {t("lockTime", { window: formatDuration(device.approvalMinutes), grace: formatDuration(device.graceMinutes) })}
          </Text>}
          {device.reason && <Text style={{ color }}>{t("reason", { reason: device.reason })}</Text>}
          {(device.status === "starting" || autoStarting && device.status === "idle") && <Text style={{ color }}>{t("opening")}</Text>}
          {device.status === "checking" && <Text style={{ color }}>{t("minting")}</Text>}
          {staleNotice && <Text accessibilityRole="alert" style={{ color }}>{t("staleNotice")}</Text>}
          {device.status === "ready" && device.verificationUrl && device.expiresAt !== null &&
            device.expiresAt > Date.now() && !staleNotice && !approval.isError && lockState === "locked" && <>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
              <Text selectable style={{ color, fontSize: 32, fontWeight: "700" }}>{device.code}</Text>
              {button(t("passkey"), () => {
                if (Date.now() < device.expiresAt!) open(device.verificationUrl!);
              })}
            </View>
            <Text style={{ color }}>{t("compare")}</Text>
            {!device.codePrefilled && <Text style={{ color }}>{t("enterCode")}</Text>}
            {device.expiresAt !== null && <Text style={{ color }}>{t("expires", { time: remaining(device.expiresAt) })}</Text>}
          </>}
          {device.message && <Text accessibilityLiveRegion="polite" style={{ color }}>{device.message}</Text>}
          {!pending && device.choices.length > 1 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {device.choices.map(name => button(name, () => setSelectedBundle(name), false,
              name !== (device.choices.includes(selectedBundle ?? "") ? selectedBundle : device.choices[0])))}
          </View>}
          {pending ? !staleNotice && button(t("cancel"), () => manageRequest("cancel"), false, true)
            : !autoStarting && (params.notification || prepared.current === host.id + ":" + workspaceId || state.phase !== "unapproved" || device.status !== "idle")
              && button(t("prepare"), () => manageRequest("start"), lockState !== "locked", true)}
        </View>}
        <View style={card}>
          {button(showPaste ? t("closePaste") : t("pasteOption"), () => {
            if (showPaste) clearPaste();
            setShowPaste(!showPaste);
          }, false, true)}
          {showPaste && <>
            {state.vaultOrigin && state.proxyOrigin
              ? <Text style={{ color }}>{t("destination", { vault: state.vaultOrigin, proxy: state.proxyOrigin })}</Text>
              : <Text style={{ color }}>{t("unavailableSetup")}</Text>}
            <Text style={{ color }}>{t("tokenHint")}</Text>
            {pending && <Text style={{ color }}>{t("cancelBeforePaste")}</Text>}
            <Text style={{ color }}>{t("durationHint", { time: formatDuration(state.approvalMinutes + state.graceMinutes) })}</Text>
            {state.vaultOrigin && button(t("openVault"), () => open(state.vaultOrigin!), false, true)}
            <TextInput ref={input} accessibilityLabel={t("tokenInput")}
              secureTextEntry autoCorrect={false} autoCapitalize="none" maxLength={8192}
              placeholder={clipboardReady ? t("pasted") : t("tokenInput")} placeholderTextColor={color}
              editable={canPaste && !busy}
              onChangeText={value => {
                token.current = value;
                setHasPaste(value.trim().length > 0);
                setClipboardReady(false);
              }}
              style={{ color, padding: 10, borderWidth: 1, borderColor: theme.colors.accent, borderRadius: 8 }} />
            {canPasteFromClipboard() && button(t("paste"), () => void clipboard(), !canPaste, true)}
            {button(t(state.softAt === null ? "approveToken" : "replaceToken"), submit, !hasPaste || !canPaste)}
            {message && <Text accessibilityRole="alert" style={{ color }}>{message}</Text>}
          </>}
        </View>
      </>}
      {message && !showPaste && <Text accessibilityLiveRegion="polite" style={{ color }}>{message}</Text>}
    </ScrollView>
  );
}
