import { openExternalUrl, useRpc, useTranslation, type PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Icon, SettingsCard } from "@getpaseo/plugin/client/ui";
import { Badge, Button, Callout, Chip, Choice, Failure, Field, fontSizes, Progress, type Tone } from "./panel-parts";
import { approveLease, cancelDevice, getDevice, getLease, getLock, revokeLease, startDevice, type LeaseResult } from "../shared/contracts";
import { formatDuration } from "../shared/duration";
import { messages } from "./messages";
import { canPasteFromClipboard, pasteFromClipboard } from "./web";

const statuses = {
  unapproved: { label: "approval", detail: "approvalDetail", tone: "warning", icon: "KeyRound" },
  checking: { label: "checking", detail: "checkingDetail", tone: "neutral", icon: "Loader" },
  paused: { label: "paused", detail: "pausedDetail", tone: "warning", icon: "Pause" },
  active: { label: "approved", detail: "approvedDetail", tone: "success", icon: "ShieldCheck" },
  draining: { label: "draining", tone: "warning", icon: "Hourglass" },
  revoking: { label: "revoked", detail: "noAccess", tone: "danger", icon: "ShieldOff" },
  unavailable: { label: "unavailable", detail: "noAccess", tone: "danger", icon: "ShieldAlert" },
} as const;
const endingSoonMs = 15 * 60_000;

function remaining(deadline: number): string {
  const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return seconds < 60 ? seconds + " s" : formatDuration(Math.ceil(seconds / 60));
}

function clock(deadline: number): string {
  const date = new Date(deadline);
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === new Date().toDateString()) return time;
  const nearby = Math.abs(deadline - Date.now()) < 6 * 24 * 60 * 60_000;
  return (nearby ? date.toLocaleDateString([], { weekday: "short" }) : date.toLocaleDateString()) + " " + time;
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
  const retry = useRef<(() => void) | undefined>(undefined);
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
  const muted = theme.colors.foregroundMuted;
  const size = fontSizes(theme);
  const text = { color, fontSize: size.base, lineHeight: Math.round(size.base * 1.45) };
  const hint = { color: muted, fontSize: size.sm, lineHeight: Math.round(size.sm * 1.5) };
  const button = (label: string, handler: () => void, disabled = false, kind: "primary" | "secondary" | "danger" | "dangerFill" = "secondary", icon?: string) =>
    <Button key={label} theme={theme} label={label} icon={icon} kind={kind} disabled={disabled || busy} onPress={handler} />;
  const [, setTick] = useState(0);
  const counting = Boolean(state && (state.softAt !== null || device?.expiresAt != null));
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setTick(value => value + 1), 1000);
    return () => clearInterval(timer);
  }, [counting]);

  const run = async (action: () => Promise<LeaseResult>, again: () => void = () => void run(action)) => {
    retry.current = again;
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
    // The token was cleared, so trying again means pasting it again.
    void run(() => approve({ workspaceId, revision: state.revision!, paste }), () => { setMessage(""); input.current?.focus(); })
      .finally(() => { submitting.current = false; });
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
      retry.current = undefined;
      setMessage(t("pasteUnavailable"));
    }
  };

  const open = (url: string, again: () => void = () => open(url)) => {
    retry.current = again;
    setMessage("");
    void openExternalUrl(url).catch(() => setMessage(t("openFailed")));
  };
  const manageRequest = (operation: "start" | "cancel") => {
    if (operation === "start") setManualRevision(revision);
    prepared.current = host.id + ":" + workspaceId;
    retry.current = () => manageRequest(operation);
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
    retry.current = () => manageRequest("start");
    void start({ workspaceId, ifIdle: true }).then(result => {
      if (result.message) setMessage(result.message);
      return approval.refetch();
    })
      .catch(() => setMessage(t("actionFailed"))).finally(() => setAutoStarting(false));
  }, [host.id, workspaceId, params.notification, lockState, state?.phase, device?.status, device?.bundle, showPaste, start, approval, t]);

  const staleNotice = Boolean(params.requestId && device && params.requestId !== device.requestId && manualRevision !== revision);

  const blocked = lockState === "unlocked" || lockState === "mismatch" || lockState === "unavailable";
  const lockNotice = lockState === "unlocked" ? "lockInSettings" : lockState === "mismatch" ? "lockMismatch" : "lockUnavailable";

  const failure = (notice: string) => {
    const again = retry.current;
    return notice === t("pasteUnavailable")
      ? <Text accessibilityRole="alert" style={text}>{notice}</Text>
      : <Failure theme={theme} title={t("errorTitle")} message={notice}>
        {again && button(t("tryAgain"), again, false, "secondary", "RotateCw")}
      </Failure>;
  };
  const requestFailed = device?.status === "error" || device?.status === "blocked";

  const statusCard = (view: NonNullable<typeof state>) => {
    const blockedOnly = blocked && view.phase === "unapproved";
    const live = view.phase === "active" || view.phase === "draining";
    const ending = view.phase === "active" && view.softAt !== null && view.softAt - Date.now() <= endingSoonMs;
    const status = statuses[view.phase];
    const tone: Tone = blockedOnly ? "danger" : ending ? "warning" : status.tone;
    const deadline = view.phase === "draining" ? view.hardAt : view.softAt;
    const total = view.phase === "draining" && view.hardAt !== null && view.softAt !== null
      ? view.hardAt - view.softAt : view.approvalMinutes * 60_000;
    return <SettingsCard>
      <View style={{ padding: 16, gap: 14 }}>
        <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
          <Badge theme={theme} tone={tone} icon={blockedOnly ? "Lock" : status.icon} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text accessibilityRole="header" style={{ color, fontSize: size.xl, fontWeight: "700" }}>
              {t(blockedOnly ? "blocked" : ending ? "endingSoon" : status.label)}
            </Text>
            {!blockedOnly && <Text style={hint}>
              {view.phase === "draining" && view.hardAt !== null
                ? t("drainingDetail", { time: clock(view.hardAt) }) : view.phase !== "draining" && t(statuses[view.phase].detail)}
            </Text>}
          </View>
        </View>
        {blockedOnly && <Text accessibilityRole="alert" style={text}>{t(lockNotice)}</Text>}
        {view.softAt !== null && deadline !== null && <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: 10 }}>
            <Text style={{ color, fontSize: size.huge, fontWeight: "700", fontVariant: ["tabular-nums"] }}>
              {remaining(deadline)}
            </Text>
            <Text style={hint}>
              {t(view.phase === "draining" ? "untilCutoff" : "leftUntil", { time: clock(deadline) })}
            </Text>
          </View>
          {live && total > 0 && <Progress theme={theme} tone={tone} value={(deadline - Date.now()) / total} label={t("timeLeft")} />}
          {view.phase !== "draining" && view.hardAt !== null && view.hardAt > view.softAt &&
            <Text style={hint}>{t("cutoff", { time: clock(view.hardAt) })}</Text>}
          {view.expiresAt !== null && view.hardAt !== null && view.expiresAt > view.hardAt &&
            <Text style={hint}>{t("longerVaultLease", { time: new Date(view.expiresAt).toLocaleString() })}</Text>}
        </View>}
        {(view.bundle || view.services.length > 0) && <Field theme={theme}
          label={view.bundle ? t("bundle", { bundle: view.bundle }) : t("services")}>
          {view.services.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {view.services.map(name => <Chip key={name} theme={theme} icon="Plug" label={name} />)}
          </View>}
        </Field>}
        {view.leaseOrigin && view.leaseProxy &&
          (view.leaseOrigin !== view.vaultOrigin || view.leaseProxy !== view.proxyOrigin) &&
          <Callout theme={theme} tone="warning" icon="TriangleAlert">
            <Text style={text}>{t("destination", { vault: view.leaseOrigin, proxy: view.leaseProxy })}</Text>
          </Callout>}
        {view.pending > 0 && <Callout theme={theme} tone="warning" icon="Clock">
          <Text style={text}>{t("pendingRevoke", { count: view.pending })}</Text>
        </Callout>}
        {(view.toolDelivery === "unavailable" || view.toolDelivery === "mixed") &&
          <Callout theme={theme} tone="warning" icon="TriangleAlert"><Text style={text}>{t("delivery")}</Text></Callout>}
        {view.softAt !== null && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, justifyContent: "flex-end",
          borderTopWidth: 1, borderTopColor: theme.colors.border, paddingTop: 12 }}>
          {confirmRevoke && button(t("cancel"), () => setConfirmRevoke(false))}
          {confirmRevoke
            ? button(t("confirmRevoke"), () => { setConfirmRevoke(false); void run(() => revoke({ workspaceId })); }, false, "dangerFill", "ShieldOff")
            : button(t("revoke"), () => setConfirmRevoke(true), false, "danger", "ShieldOff")}
        </View>}
      </View>
    </SettingsCard>;
  };

  const requestSection = (view: NonNullable<typeof state>, request: NonNullable<typeof device>) => {
    const shownCode = request.status === "ready" && request.verificationUrl && request.expiresAt !== null &&
      request.expiresAt > Date.now() && !staleNotice && !approval.isError && lockState === "locked";
    const selected = request.choices.includes(selectedBundle ?? "") ? selectedBundle : request.choices[0];
    const prepare = !pending && !autoStarting &&
      (params.notification || prepared.current === host.id + ":" + workspaceId || view.phase !== "unapproved" || request.status !== "idle");
    // While approvals are blocked and nothing is open, the card would offer a choice without a button.
    if (blocked && !pending && !prepare && !request.bundle && !request.message && !staleNotice) return null;
    return <View style={{ gap: 6 }}>
      <Text accessibilityRole="header" style={[hint, { paddingHorizontal: 4 }]}>
        {t(view.softAt === null ? "requestTitle" : "renewTitle")}
      </Text>
      <SettingsCard>
        <View style={{ padding: 16, gap: 14 }}>
          {request.bundle && <Field theme={theme} label={t("bundleLabel")}>
            <Text style={{ color, fontSize: size.xl, fontWeight: "700" }}>{request.bundle}</Text>
          </Field>}
          {request.reason && <Field theme={theme} label={t("reasonLabel")}>
            <View style={{ borderLeftWidth: 3, borderLeftColor: theme.colors.border, paddingLeft: 10 }}>
              <Text style={text}>{request.reason}</Text>
            </View>
          </Field>}
          {request.approvalMinutes !== null && request.graceMinutes !== null && <Field theme={theme} label={t("durationLabel")}>
            <Text style={text}>{t("durationValue", {
              window: formatDuration(request.approvalMinutes), grace: formatDuration(request.graceMinutes) })}</Text>
          </Field>}
          {(request.status === "starting" || autoStarting && request.status === "idle") && <Text style={hint}>{t("opening")}</Text>}
          {request.status === "checking" && <Text style={hint}>{t("minting")}</Text>}
          {staleNotice && <Callout theme={theme} tone="warning" icon="TriangleAlert">
            <Text accessibilityRole="alert" style={text}>{t("staleNotice")}</Text>
          </Callout>}
          {shownCode && <>
            <View style={{ alignItems: "center", gap: 4, paddingVertical: 14, paddingHorizontal: 8, borderRadius: 10,
              borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface0 }}>
              <Text style={hint}>{t("codeLabel")}</Text>
              <Text selectable style={{ color, fontSize: size.huge + 4, fontWeight: "700", letterSpacing: 4,
                fontVariant: ["tabular-nums"], textAlign: "center" }}>{request.code}</Text>
              <Text style={hint}>{t("expires", { time: remaining(request.expiresAt!) })}</Text>
            </View>
            {button(t("passkey"), () => {
              const approveNow = () => { if (Date.now() < request.expiresAt!) open(request.verificationUrl!, approveNow); };
              approveNow();
            }, false, "primary", "Fingerprint")}
            <Callout theme={theme} tone="warning" icon="ShieldAlert">
              <Text style={text}>{t("compare")}</Text>
              {!request.codePrefilled && <Text style={text}>{t("enterCode")}</Text>}
            </Callout>
          </>}
          {request.message && (requestFailed
            ? <Failure theme={theme} title={t("errorTitle")} message={request.message}>
              {prepare && button(t("tryAgain"), () => manageRequest("start"), lockState !== "locked", "primary", "RotateCw")}
            </Failure>
            : <Text accessibilityLiveRegion="polite" style={text}>{request.message}</Text>)}
          {!pending && request.choices.length > 1 && <Field theme={theme} label={t("chooseBundle")}>
            <View accessibilityRole="radiogroup" style={{ gap: 6 }}>
              {request.choices.map(name => <Choice key={name} theme={theme} label={name} selected={name === selected}
                disabled={busy} onPress={() => setSelectedBundle(name)} />)}
            </View>
          </Field>}
          {pending ? !staleNotice && button(t("cancel"), () => manageRequest("cancel"))
            : prepare && !(requestFailed && request.message) && button(t("prepare"), () => manageRequest("start"),
              lockState !== "locked", view.softAt === null ? "primary" : "secondary", "Fingerprint")}
        </View>
      </SettingsCard>
    </View>;
  };

  return (
    <ScrollView testID="agent-vault-panel" style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 14, width: "100%", maxWidth: 560, alignSelf: "center" }}>
      {!state && (query.isError
        ? <Failure theme={theme} title={t("errorTitle")} message={t("unavailable")}>
          {button(t("tryAgain"), () => void query.refetch(), false, "secondary", "RotateCw")}
        </Failure>
        : <Text style={text}>{t("loading")}</Text>)}
      {state && <>
        {blocked && state.phase !== "unapproved" && <Callout theme={theme} tone="danger" icon="Lock">
          <Text accessibilityRole="alert" style={text}>{t(lockNotice)}</Text>
        </Callout>}
        {statusCard(state)}
        {message && !showPaste && message !== device?.message && failure(message)}
        {device && device.status !== "disabled" && requestSection(state, device)}
        <View style={{ gap: 8 }}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: showPaste }} disabled={busy}
            onPress={() => {
              if (showPaste) clearPaste();
              setShowPaste(!showPaste);
            }}
            style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, paddingHorizontal: 4 }}>
            <Icon name="KeyRound" size={14} color={muted} />
            <Text style={{ color: muted, fontSize: size.base, flex: 1 }}>{t(showPaste ? "closePaste" : "pasteOption")}</Text>
            <Icon name={showPaste ? "ChevronUp" : "ChevronDown"} size={16} color={muted} />
          </Pressable>
          {showPaste && <SettingsCard>
            <View style={{ padding: 16, gap: 12 }}>
              {state.vaultOrigin && state.proxyOrigin
                ? <Text style={text}>{t("destination", { vault: state.vaultOrigin, proxy: state.proxyOrigin })}</Text>
                : <Text style={text}>{t("unavailableSetup")}</Text>}
              <Text style={hint}>{t("tokenHint")}</Text>
              {pending && <Callout theme={theme} tone="warning" icon="TriangleAlert">
                <Text style={text}>{t("cancelBeforePaste")}</Text>
              </Callout>}
              <Text style={hint}>{t("durationHint", { time: formatDuration(state.approvalMinutes + state.graceMinutes) })}</Text>
              {state.vaultOrigin && button(t("openVault"), () => open(state.vaultOrigin!), false, "secondary", "ExternalLink")}
              <TextInput ref={input} accessibilityLabel={t("tokenInput")}
                secureTextEntry autoCorrect={false} autoCapitalize="none" maxLength={8192}
                placeholder={clipboardReady ? t("pasted") : t("tokenInput")} placeholderTextColor={muted}
                editable={canPaste && !busy}
                onChangeText={value => {
                  token.current = value;
                  setHasPaste(value.trim().length > 0);
                  setClipboardReady(false);
                }}
                style={{ color, minHeight: 44, padding: 10, borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10 }} />
              {canPasteFromClipboard() && button(t("paste"), () => void clipboard(), !canPaste, "secondary", "ClipboardPaste")}
              {button(t(state.softAt === null ? "approveToken" : "replaceToken"), submit, !hasPaste || !canPaste, "primary")}
              {message && failure(message)}
            </View>
          </SettingsCard>}
        </View>
      </>}
      {!state && message && failure(message)}
    </ScrollView>
  );
}
