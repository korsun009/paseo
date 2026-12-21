import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";
import { useCallback, useMemo } from "react";

type Theme = PluginWorkspacePanelProps["theme"];
export function studioStyles(theme: Theme) {
  const c = theme.colors;
  return {
    colors: c,
    root: { flex: 1, backgroundColor: c.surface0 },
    body: { padding: 16, gap: 16 },
    row: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      flexWrap: "wrap" as const,
      gap: 8,
    },
    gap: { gap: 10 },
    column: { flex: 1, minWidth: 0, gap: 12 },
    section: {
      borderRadius: 14,
      backgroundColor: c.surface1,
      borderWidth: 1,
      borderColor: c.border,
      padding: 14,
      gap: 12,
    },
    title: { fontSize: theme.fontSize?.xl ?? 20, fontWeight: "700" as const, color: c.foreground },
    label: {
      fontSize: theme.fontSize?.base ?? 14,
      fontWeight: "600" as const,
      color: c.foreground,
    },
    copy: { fontSize: theme.fontSize?.base ?? 14, color: c.foreground },
    muted: { fontSize: theme.fontSize?.sm ?? 12, color: c.foregroundMuted },
    danger: { fontSize: theme.fontSize?.base ?? 14, color: c.statusDanger },
    warning: { fontSize: theme.fontSize?.base ?? 14, color: c.statusWarning },
    input: {
      backgroundColor: c.surface0,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: 8,
      padding: 10,
      color: c.foreground,
      minHeight: 40,
      fontSize: theme.fontSize?.base ?? 14,
    },
    rule: { borderTopColor: c.border, borderTopWidth: 1, paddingTop: 12, gap: 10 },
  };
}
export type Styles = ReturnType<typeof studioStyles>;
export function Action({
  s,
  title,
  onPress,
  icon,
  primary = false,
  disabled = false,
  testID,
}: {
  s: Styles;
  title: string;
  onPress: () => void;
  icon?: string;
  primary?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const c = s.colors;
  const color = primary ? c.accentForeground : c.foreground;
  const style = useCallback(
    ({ pressed }: { pressed: boolean }) => ({
      flexDirection: "row" as const,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      gap: 6,
      borderRadius: 9,
      paddingHorizontal: 12,
      paddingVertical: 9,
      minHeight: 38,
      maxWidth: "100%" as const,
      backgroundColor: primary ? c.accent : c.surface2,
      opacity: (disabled ? 0.45 : 1) * (pressed ? 0.68 : 1),
    }),
    [primary, disabled, c],
  );
  const text = useMemo(() => ({ ...s.label, color, flexShrink: 1 }), [s, color]);
  return (
    <Pressable
      testID={testID}
      accessibilityLabel={title}
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={style}
    >
      {icon ? <Icon name={icon} color={color} size={16} /> : null}
      <Text style={text}>{title}</Text>
    </Pressable>
  );
}
export function Field({
  s,
  title,
  value,
  placeholder,
  onChange,
  lines = 1,
  testID,
}: {
  s: Styles;
  title: string;
  value: string;
  placeholder?: string;
  onChange: (text: string) => void;
  lines?: number;
  testID?: string;
}) {
  const style = useMemo(
    () => [
      s.input,
      lines > 1 ? { minHeight: lines * 23, textAlignVertical: "top" as const } : null,
    ],
    [s, lines],
  );
  return (
    <View style={s.gap}>
      <Text style={s.label}>{title}</Text>
      <TextInput
        testID={testID}
        accessibilityLabel={title}
        value={value}
        onChangeText={onChange}
        autoCorrect={false}
        autoCapitalize="none"
        style={style}
        multiline={lines > 1}
        placeholder={placeholder}
        placeholderTextColor={s.colors.foregroundMuted}
      />
    </View>
  );
}
