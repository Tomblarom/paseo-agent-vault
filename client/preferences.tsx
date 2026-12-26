import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsInput, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text } from "react-native";
import { settings, type VaultSettings } from "../shared/contracts";

export function VaultPreferences({ theme }: PluginSurfaceProps) {
  const document = useSettings(settings);
  const [error, setError] = useState("");
  if (document.status !== "ready") {
    return <Text style={{ color: theme.colors.foreground }}>
      {document.status === "loading" ? "Reading settings…" : "Agent Vault settings are unavailable."}
    </Text>;
  }
  return <Form key={document.revision} values={document.values} saving={document.saving}
    error={error} save={values => {
      setError("");
      void document.save(values, document.revision).then(ok => { if (!ok) setError("Settings could not be saved."); });
    }} />;
}

function Form({ values, saving, error, save }: {
  values: VaultSettings; saving: boolean; error: string; save: (values: VaultSettings) => void;
}) {
  const [draft, setDraft] = useState({
    ...values, approvalMinutes: String(values.approvalMinutes),
    graceMinutes: String(values.graceMinutes), reminderMinutes: String(values.reminderMinutes),
  });
  const [invalid, setInvalid] = useState(false);
  const updateText = (key: "vaultUrl" | "proxyAddress" | "caFingerprint" | "approvalMinutes" | "graceMinutes" | "reminderMinutes") =>
    (text: string) => setDraft(previous => ({ ...previous, [key]: text }));
  const submit = () => {
    const parsed = settings.schema.safeParse({
      ...draft, approvalMinutes: Number(draft.approvalMinutes),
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
        <SettingsInput label="Proxy CA fingerprint" hint="Optional. The proxy certificate is always checked against Vault."
          initialValue={draft.caFingerprint} onChangeText={updateText("caFingerprint")} />
        <SettingsSwitch label="Allow public plain HTTP" hint="Anyone who can observe that connection can read the session token."
          value={draft.allowPublicPlainHttp} onValueChange={value => setDraft(previous => ({ ...previous, allowPublicPlainHttp: value }))} />
      </SettingsCard>
    </SettingsSection>
    <SettingsSection title="Isolation">
      <SettingsCard>
        <SettingsSwitch label="Hide the journal with Bubblewrap"
          hint="Linux only. Applies to subsequent agent, workspace terminal and setup launches. Shared services remain reachable."
          value={draft.bubblewrap} onValueChange={value => setDraft(previous => ({ ...previous, bubblewrap: value }))} />
      </SettingsCard>
    </SettingsSection>
    <SettingsSection title="Approval windows">
      <SettingsCard>
        <SettingsInput label="Approval duration in minutes" initialValue={draft.approvalMinutes} onChangeText={updateText("approvalMinutes")} />
        <SettingsInput label="Grace period in minutes" initialValue={draft.graceMinutes} onChangeText={updateText("graceMinutes")} />
        <SettingsInput label="Reminder in minutes" hint="Minutes before the window ends. Set 0 to turn reminders off."
          initialValue={draft.reminderMinutes} onChangeText={updateText("reminderMinutes")} />
        <SettingsAction label="Save Agent Vault settings" actionLabel="Save" disabled={saving} onPress={submit}
          error={invalid ? "Enter valid connection values and whole minutes." : error || undefined} />
      </SettingsCard>
    </SettingsSection>
  </>;
}
