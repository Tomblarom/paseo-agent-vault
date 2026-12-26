import { useRpc, useSettings, useTranslation, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text } from "react-native";
import { settings, testConnection, type VaultSettings } from "../shared/contracts";
import { messages } from "./messages";

export function VaultPreferences({ theme }: PluginSurfaceProps) {
  const document = useSettings(settings);
  const [error, setError] = useState("");
  if (document.status !== "ready") {
    return <Text style={{ color: theme.colors.foreground }}>
      {document.status === "loading" ? "Reading settings…" : "Agent Vault settings are unavailable."}
    </Text>;
  }
  return <Form key={document.revision} values={document.values} saving={document.saving} color={theme.colors.foreground}
    error={error} save={values => {
      setError("");
      void document.save(values, document.revision).then(ok => { if (!ok) setError("Settings could not be saved."); });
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
  const [checks, setChecks] = useState<{ step: string; message: string; ok: boolean }[]>([]);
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
  return <>
    <SettingsSection title="Connection">
      <SettingsCard>
        <SettingsInput label="Vault URL" initialValue={draft.vaultUrl} placeholder="https://vault.example.com" onChangeText={updateText("vaultUrl")} />
        <SettingsInput label="Proxy address" initialValue={draft.proxyAddress} placeholder="vault-proxy.example.com:17323" onChangeText={updateText("proxyAddress")} />
        <SettingsAction label={t("passkeySettings")} actionLabel={oauth ? "−" : "+"} onPress={() => setOAuth(!oauth)} />
        {oauth && <>
          <SettingsInput label="OpenID issuer" initialValue={draft.issuer} onChangeText={updateText("issuer")} />
          <SettingsInput label="Public client ID" initialValue={draft.clientId} onChangeText={updateText("clientId")} />
          <SettingsInput label="Agent Vault project ID" initialValue={draft.vaultProjectId} onChangeText={updateText("vaultProjectId")} />
          <SettingsInput label="Vault machine identity ID" initialValue={draft.vaultIdentityId} onChangeText={updateText("vaultIdentityId")} />
          <SettingsInput label="Default access bundle" initialValue={draft.defaultBundle} onChangeText={updateText("defaultBundle")} />
          <SettingsInput label="Other allowed bundles" hint="Separate bundle names with commas."
            initialValue={draft.allowedBundles} onChangeText={updateText("allowedBundles")} />
          <Text style={{ color }}>The administrator must also set these values in approval.json on the Paseo host.</Text>
        </>}
        <SettingsAction label={t("advanced")} actionLabel={advanced ? "−" : "+"} onPress={() => setAdvanced(!advanced)} />
        {advanced && <>
        <SettingsInput label="Proxy CA fingerprint" hint="Optional. The proxy certificate is always checked against Vault."
          initialValue={draft.caFingerprint} onChangeText={updateText("caFingerprint")} />
        <SettingsSwitch label="Allow public plain HTTP" hint="Anyone who can observe that connection can read the session token."
          value={draft.allowPublicPlainHttp} onValueChange={value => setDraft(previous => ({ ...previous, allowPublicPlainHttp: value }))} />
        <SettingsSwitch label="Hide the journal with Bubblewrap"
          hint="Linux only. Applies to subsequent agent, workspace terminal and setup launches. Shared services remain reachable."
          value={draft.bubblewrap} onValueChange={value => setDraft(previous => ({ ...previous, bubblewrap: value }))} />
        <SettingsInput label="Approval duration in minutes" initialValue={draft.approvalMinutes} onChangeText={updateText("approvalMinutes")} />
        <SettingsInput label="Grace period in minutes" initialValue={draft.graceMinutes} onChangeText={updateText("graceMinutes")} />
        <SettingsInput label="Reminder in minutes" hint="Minutes before the window ends. Set 0 to turn reminders off."
          initialValue={draft.reminderMinutes} onChangeText={updateText("reminderMinutes")} />
        </>}
        <SettingsAction label="Save Agent Vault settings" actionLabel="Save" disabled={saving} onPress={submit}
          error={invalid ? "Enter valid connection values and whole minutes." : error || undefined} />
        <SettingsAction label={t("testHint")} actionLabel={testing ? t("testing") : t("test")} disabled={testing || saving}
          onPress={() => {
            setTesting(true);
            setChecks([]);
            void test({}).then(setChecks).catch(() => {
              setChecks([{ step: t("test"), ok: false, message: t("actionFailed") }]);
            }).finally(() => setTesting(false));
          }} />
        {checks.map(check => <Text key={check.step} style={{ color }} accessibilityLiveRegion="polite">
          {check.ok ? "✓ " : "• "}{check.step} · {check.message}
        </Text>)}
      </SettingsCard>
    </SettingsSection>
  </>;
}
