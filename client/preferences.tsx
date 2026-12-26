import { useRpc, useSettings, useTranslation, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { copyText, SettingsAction, SettingsCard, SettingsInput, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text } from "react-native";
import { settings, testConnection, type VaultSettings } from "../shared/contracts";
import { messages } from "./messages";

export function VaultPreferences({ theme }: PluginSurfaceProps) {
  const document = useSettings(settings);
  const { t } = useTranslation(messages);
  const [error, setError] = useState("");
  if (document.status !== "ready") {
    return <Text style={{ color: theme.colors.foreground }}>
      {document.status === "loading" ? t("settingsLoading") : t("settingsUnavailable")}
    </Text>;
  }
  return <Form key={document.revision} values={document.values} saving={document.saving} color={theme.colors.foreground}
    error={error} save={values => {
      setError("");
      void document.save(values, document.revision).then(ok => { if (!ok) setError(t("settingsFailed")); });
    }} />;
}

function Form({ values, saving, error, save, color }: {
  values: VaultSettings; saving: boolean; error: string; save: (values: VaultSettings) => void; color: string;
}) {
  const { t } = useTranslation(messages);
  const test = useRpc(testConnection);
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
  const [copyStatus, setCopyStatus] = useState("");
  const updateText = (key: "vaultUrl" | "proxyAddress" | "caFingerprint" | "approvalMinutes" | "graceMinutes" |
    "reminderMinutes" | "issuer" | "clientId" | "vaultProjectId" | "vaultIdentityId" | "defaultBundle" | "allowedBundles") =>
    (text: string) => setDraft(previous => ({ ...previous, [key]: text }));
  const submit = () => {
    const parsed = settings.schema.safeParse({
      ...draft, allowedBundles: draft.allowedBundles.split(",").map(value => value.trim()).filter(Boolean),
      approvalMinutes: Number(draft.approvalMinutes),
      graceMinutes: Number(draft.graceMinutes), reminderMinutes: Number(draft.reminderMinutes),
    });
    setInvalid(!parsed.success);
    if (parsed.success) save(parsed.data);
  };
  const copyPins = async () => {
    const {
      issuer, clientId, vaultUrl, proxyAddress, caFingerprint, allowPublicPlainHttp, vaultProjectId, vaultIdentityId,
      defaultBundle, allowedBundles, approvalMinutes, graceMinutes,
    } = values;
    try {
      await copyText(JSON.stringify({
        issuer, clientId, vaultUrl, proxyAddress, caFingerprint, allowPublicPlainHttp, vaultProjectId, vaultIdentityId,
        defaultBundle, allowedBundles, approvalMinutes, graceMinutes, endpointOrigins: [],
      }, null, 2));
      setCopyStatus(t("copiedPins"));
    } catch { setCopyStatus(t("copyUnavailable")); }
  };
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
        <Text style={{ color }}>{t("pinSetup")}</Text>
        <SettingsAction label={t("exportPins")} actionLabel="Copy approval.json"
          disabled={!values.vaultUrl || !values.proxyAddress}
          onPress={() => void copyPins()} />
        {copyStatus && <Text style={{ color }} accessibilityLiveRegion="polite">{copyStatus}</Text>}
        <SettingsAction label={t("testHint")} actionLabel={testing ? t("testing") : t("test")} disabled={testing || saving}
          onPress={() => {
            setTesting(true);
            setChecks([]);
            void test({}).then(setChecks).catch(() => {
              setChecks([{ step: t("test"), ok: false, message: t("actionFailed") }]);
            }).finally(() => setTesting(false));
          }} />
        {checks.map(check => <Text key={check.step} style={{ color }} accessibilityLiveRegion="polite">
          {check.checked === false ? "— " : check.ok ? "✓ " : "• "}{check.step} · {check.message}
        </Text>)}
      </SettingsCard>
    </SettingsSection>
  </>;
}
