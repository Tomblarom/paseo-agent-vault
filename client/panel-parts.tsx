import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

export type Tone = "success" | "warning" | "danger" | "neutral";

export function toneColor(theme: PluginTheme, tone: Tone): string {
  if (tone === "success") return theme.colors.statusSuccess;
  if (tone === "warning") return theme.colors.statusWarning;
  if (tone === "danger") return theme.colors.statusDanger;
  return theme.colors.foregroundMuted;
}

export function fontSizes(theme: PluginTheme) {
  const size = theme.fontSize;
  return {
    sm: size?.sm ?? 12, base: size?.base ?? 14, lg: size?.lg ?? 16,
    xl: size?.xl ?? 18, huge: size?.["3xl"] ?? 30,
  };
}

/** A translucent layer of a theme color. Works with any color format the host supplies. */
function Tint({ color, radius }: { color: string; radius: number }) {
  return <View pointerEvents="none"
    style={[StyleSheet.absoluteFill, { backgroundColor: color, opacity: 0.12, borderRadius: radius }]} />;
}

export function Badge({ theme, tone, icon }: { theme: PluginTheme; tone: Tone; icon: string }) {
  const color = toneColor(theme, tone);
  return <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
    <Tint color={color} radius={22} />
    <Icon name={icon} size={22} color={color} />
  </View>;
}

export function Callout({ theme, tone, icon, children }: {
  theme: PluginTheme; tone: Tone; icon: string; children: ReactNode;
}) {
  const color = toneColor(theme, tone);
  return <View style={{ flexDirection: "row", gap: 10, padding: 12, borderRadius: 10 }}>
    <Tint color={color} radius={10} />
    <View style={{ paddingTop: 1 }}><Icon name={icon} size={16} color={color} /></View>
    <View style={{ flex: 1, gap: 4 }}>{children}</View>
  </View>;
}

/** A failure, marked as one, with its way out when there is one. */
export function Failure({ theme, title, message, children }: {
  theme: PluginTheme; title: string; message: string; children?: ReactNode;
}) {
  const color = theme.colors.statusDanger;
  return <View accessibilityRole="alert" style={{ gap: 10, padding: 14, borderRadius: 10, borderWidth: 1, borderColor: color }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Icon name="CircleAlert" size={18} color={color} />
      <Text style={{ color, fontWeight: "700", fontSize: fontSizes(theme).base, flex: 1 }}>{title}</Text>
    </View>
    <Text selectable style={{ color: theme.colors.foreground, fontSize: fontSizes(theme).base }}>{message}</Text>
    {children}
  </View>;
}

export type ButtonKind = "primary" | "secondary" | "danger" | "dangerFill";

export function Button({ theme, label, icon, kind = "secondary", disabled = false, onPress }: {
  theme: PluginTheme; label: string; icon?: string; kind?: ButtonKind; disabled?: boolean; onPress: () => void;
}) {
  const fill = kind === "primary" ? theme.colors.accent : kind === "dangerFill" ? theme.colors.statusDanger : "transparent";
  const color = kind === "primary" ? theme.colors.accentForeground : kind === "dangerFill" ? theme.colors.surface0
    : kind === "danger" ? theme.colors.statusDanger : theme.colors.foreground;
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({
      flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8,
      minHeight: kind === "primary" ? 48 : 44, paddingVertical: 10, paddingHorizontal: 16, borderRadius: 10,
      backgroundColor: fill, borderWidth: kind === "secondary" || kind === "danger" ? 1 : 0,
      borderColor: kind === "danger" ? theme.colors.statusDanger : theme.colors.border,
      opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
    })}>
    {icon && <Icon name={icon} size={16} color={color} />}
    <Text style={{ color, fontWeight: "600", fontSize: fontSizes(theme).base, flexShrink: 1, textAlign: "center" }}>{label}</Text>
  </Pressable>;
}

export function Chip({ theme, label, icon }: { theme: PluginTheme; label: string; icon: string }) {
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 5, paddingHorizontal: 10,
    borderRadius: 999, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface2,
    maxWidth: "100%" }}>
    <Icon name={icon} size={12} color={theme.colors.foregroundMuted} />
    <Text style={{ color: theme.colors.foreground, fontSize: fontSizes(theme).sm, flexShrink: 1 }}>{label}</Text>
  </View>;
}

/** A selectable option. It is deliberately quieter than a button and never filled with the accent color. */
export function Choice({ theme, label, selected, disabled, onPress }: {
  theme: PluginTheme; label: string; selected: boolean; disabled: boolean; onPress: () => void;
}) {
  return <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }} disabled={disabled}
    onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44,
      paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, opacity: disabled ? 0.5 : 1,
      borderColor: selected ? theme.colors.foregroundMuted : theme.colors.border,
      backgroundColor: selected ? theme.colors.surface2 : "transparent" }}>
    <Icon name={selected ? "CircleDot" : "Circle"} size={16}
      color={selected ? theme.colors.foreground : theme.colors.foregroundMuted} />
    <Text style={{ color: theme.colors.foreground, fontSize: fontSizes(theme).base, flex: 1 }}>{label}</Text>
  </Pressable>;
}

export function Progress({ theme, tone, value, label }: {
  theme: PluginTheme; tone: Tone; value: number; label: string;
}) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return <View accessibilityRole="progressbar" accessibilityLabel={label}
    accessibilityValue={{ min: 0, max: 100, now: percent }}
    style={{ height: 8, borderRadius: 4, overflow: "hidden", backgroundColor: theme.colors.surface2 }}>
    <View style={{ height: 8, borderRadius: 4, width: `${percent}%`, backgroundColor: toneColor(theme, tone) }} />
  </View>;
}

export function Field({ theme, label, children }: { theme: PluginTheme; label: string; children: ReactNode }) {
  return <View style={{ gap: 4 }}>
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizes(theme).sm }}>{label}</Text>
    {children}
  </View>;
}
