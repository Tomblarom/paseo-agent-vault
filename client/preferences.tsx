import { useRpc, useSettings, useTranslation, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { createLock, getLock, settings, testConnection, type VaultSettings } from "../shared/contracts";
import { formatDuration } from "../shared/duration";
import { messages } from "./messages";

// Plain text inside a settings card needs the inset that the native rows bring themselves.
function Note({ children }: { children: ReactNode }) {
  return <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 6 }}>{children}</View>;
}

export function VaultPreferences({ theme, host }: PluginSurfaceProps) {
  const document = useSettings(settings);
  const { t } = useTranslation(messages);
  const [error, setError] = useState("");
  if (document.status !== "ready") {
    return <Text style={{ color: theme.colors.foreground }}>
      {document.status === "loading" ? t("settingsLoading") : t("settingsUnavailable")}
    </Text>;
  }
  return <Form key={document.revision} revision={document.revision} hostId={host.id}
    values={document.values} saving={document.saving} color={theme.colors.foreground}
    error={error} save={values => {
      setError("");
      void document.save(values, document.revision).then(ok => { if (!ok) setError(t("settingsFailed")); });
    }} />;
}

function Form({ revision, hostId, values, saving, error, save, color }: {
  revision: string; hostId: string; values: VaultSettings; saving: boolean; error: string;
  save: (values: VaultSettings) => void; color: string;
}) {
  const { t } = useTranslation(messages);
  const test = useRpc(testConnection);
  const lockStatus = useRpc(getLock);
  const lock = useRpc(createLock);
  const trust = useQuery({ queryKey: ["agent-vault", "settings-lock", hostId, revision],
    queryFn: () => lockStatus({}), refetchInterval: 2000, retry: false });
  const [draft, setDraft] = useState({
    ...values, approvalMinutes: String(values.approvalMinutes),
    graceMinutes: String(values.graceMinutes), reminderMinutes: String(values.reminderMinutes),
    allowedBundles: values.allowedBundles.join(", "),
  });
  const [invalid, setInvalid] = useState(false);
  const [oauth, setOAuth] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [testing, setTesting] = useState(false);
  const [checks, setChecks] = useState<{ step: string; message: string; ok: boolean; checked?: boolean }[]>([]);
  const [locking, setLocking] = useState(false);
  const [lockMessage, setLockMessage] = useState("");
  const updateText = (key: "vaultUrl" | "proxyAddress" | "caFingerprint" | "approvalMinutes" | "graceMinutes" |
    "reminderMinutes" | "issuer" | "clientId" | "vaultProjectId" | "vaultIdentityId" | "defaultBundle" | "allowedBundles") =>
    (text: string) => setDraft(previous => ({ ...previous, [key]: text }));
  const submit = () => {
    const parsed = settings.schema.refine(values => values.graceMinutes <= 120).safeParse({
      ...draft, allowedBundles: draft.allowedBundles.split(",").map(value => value.trim()).filter(Boolean),
      approvalMinutes: Number(draft.approvalMinutes),
      graceMinutes: Number(draft.graceMinutes), reminderMinutes: Number(draft.reminderMinutes),
    });
    setInvalid(!parsed.success);
    if (parsed.success) save(parsed.data);
  };
  const lockSettings = async () => {
    setLocking(true);
    setLockMessage("");
    try {
      const result = await lock({ revision });
      if (result.message) setLockMessage(result.message);
      await trust.refetch();
    } catch { setLockMessage(t("actionFailed")); }
    finally { setLocking(false); }
  };
  const lockState = trust.data?.status;
  return <>
    <SettingsSection title={t("connection")}>
      <SettingsCard>
        <SettingsInput label={t("vaultUrl")} initialValue={draft.vaultUrl} placeholder="https://vault.example.com" onChangeText={updateText("vaultUrl")} />
        <SettingsInput label={t("proxyAddress")} initialValue={draft.proxyAddress} placeholder="vault-proxy.example.com:17323" onChangeText={updateText("proxyAddress")} />
        <SettingsAction label={t("passkeySettings")} actionLabel={oauth ? "−" : "+"} onPress={() => setOAuth(!oauth)} />
        {oauth && <>
          <SettingsInput label={t("issuer")} initialValue={draft.issuer} onChangeText={updateText("issuer")} />
          <SettingsInput label={t("clientId")} initialValue={draft.clientId} onChangeText={updateText("clientId")} />
          <SettingsInput label={t("projectId")} initialValue={draft.vaultProjectId} onChangeText={updateText("vaultProjectId")} />
          <SettingsInput label={t("identityId")} initialValue={draft.vaultIdentityId} onChangeText={updateText("vaultIdentityId")} />
          <SettingsInput label={t("defaultBundle")} initialValue={draft.defaultBundle} onChangeText={updateText("defaultBundle")} />
          <SettingsInput label={t("otherBundles")} hint={t("bundleHint")}
            initialValue={draft.allowedBundles} onChangeText={updateText("allowedBundles")} />
        </>}
        <SettingsAction label={t("advanced")} actionLabel={advanced ? "−" : "+"} onPress={() => setAdvanced(!advanced)} />
        {advanced && <>
        <SettingsInput label={t("fingerprint")} hint={t("fingerprintHint")}
          initialValue={draft.caFingerprint} onChangeText={updateText("caFingerprint")} />
        <SettingsSwitch label={t("publicHttp")} hint={t("publicHttpHint")}
          value={draft.allowPublicPlainHttp} onValueChange={value => setDraft(previous => ({ ...previous, allowPublicPlainHttp: value }))} />
        <SettingsSwitch label={t("bubblewrap")}
          hint={t("bubblewrapHint")}
          value={draft.bubblewrap} onValueChange={value => setDraft(previous => ({ ...previous, bubblewrap: value }))} />
        <SettingsInput label={t("windowMinutes")} initialValue={draft.approvalMinutes} onChangeText={updateText("approvalMinutes")} />
        <SettingsInput label={t("graceMinutes")} initialValue={draft.graceMinutes} onChangeText={updateText("graceMinutes")} />
        <SettingsInput label={t("reminderMinutes")} hint={t("reminderHint")}
          initialValue={draft.reminderMinutes} onChangeText={updateText("reminderMinutes")} />
        </>}
        <SettingsAction label={t("saveSettings")} actionLabel={t("save")} disabled={saving} onPress={submit}
          error={invalid ? t("invalidSettings") : error || undefined} />
        {(lockState === "mismatch" || lockState === "unavailable" || trust.isError) &&
          <Note><Text accessibilityRole="alert" style={{ color, fontWeight: "700" }}>
            {t(lockState === "mismatch" ? "lockMismatch" : "lockUnavailable")}
          </Text></Note>}
        {lockState === "locked" && <Note><Text style={{ color }}>{t("lockedSettings")}</Text></Note>}
        {lockState === "setup" && trust.data?.message && <Note><Text style={{ color }}>{trust.data.message}</Text></Note>}
        {lockState === "unlocked" && <>
          <Note>
          <Text style={{ color, fontWeight: "700" }}>{t("lockReview")}</Text>
          <Text style={{ color }}>{t("destination", { vault: values.vaultUrl, proxy: values.proxyAddress })}</Text>
          <Text style={{ color }}>{t("fingerprint")}: {values.caFingerprint || t("lockAutomaticCa")}</Text>
          {values.allowPublicPlainHttp && <Text style={{ color }}>{t("publicHttp")} · {t("publicHttpHint")}</Text>}
          <Text style={{ color }}>{t("lockTime", { window: formatDuration(values.approvalMinutes),
            grace: formatDuration(values.graceMinutes) })}</Text>
          {values.issuer ? <>
            <Text style={{ color }}>{t("issuer")}: {values.issuer}</Text>
            <Text style={{ color }}>{t("clientId")}: {values.clientId}</Text>
            <Text style={{ color }}>{t("projectId")}: {values.vaultProjectId}</Text>
            <Text style={{ color }}>{t("identityId")}: {values.vaultIdentityId}</Text>
            <Text style={{ color }}>{t("defaultBundle")}: {values.defaultBundle}</Text>
            {values.allowedBundles.length > 0 && <Text style={{ color }}>{t("otherBundles")}: {values.allowedBundles.join(", ")}</Text>}
          </> : <Text style={{ color }}>{t("lockTokenOnly")}</Text>}
          </Note>
          <SettingsAction label={t("lockFirstWarning")} actionLabel={t("lockConfirm")}
            disabled={locking || saving || testing || checks.some(check => !check.ok) || trust.data?.revision !== revision}
            onPress={() => void lockSettings()} />
        </>}
        {lockState === "unlocked" && checks.some(check => !check.ok) &&
          <Note><Text accessibilityRole="alert" style={{ color }}>{t("lockConnectionFailed")}</Text></Note>}
        {lockMessage && <Note><Text accessibilityRole="alert" style={{ color }}>{lockMessage}</Text></Note>}
        <SettingsAction label={t("testHint")} actionLabel={testing ? t("testing") : t("test")} disabled={testing || saving}
          onPress={() => {
            setTesting(true);
            setChecks([]);
            void test({}).then(setChecks).catch(() => {
              setChecks([{ step: t("test"), ok: false, message: t("actionFailed") }]);
            }).finally(() => setTesting(false));
          }} />
        {checks.length > 0 && <Note>{checks.map(check => <Text key={check.step} style={{ color }} accessibilityLiveRegion="polite">
          {check.checked === false ? "— " : check.ok ? "✓ " : "• "}{check.step} · {check.message}
        </Text>)}</Note>}
      </SettingsCard>
    </SettingsSection>
  </>;
}
