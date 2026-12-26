import { Platform } from "react-native";

type WebClipboard = { readText?: () => Promise<string> };
const webNavigator = () => (globalThis as { navigator?: { clipboard?: WebClipboard } }).navigator;
export function canPasteFromClipboard() {
  return Platform.OS === "web" && typeof webNavigator()?.clipboard?.readText === "function";
}

export async function pasteFromClipboard() {
  return Platform.OS === "web" ? webNavigator()?.clipboard?.readText?.() : undefined;
}
