import { StyleSheet } from "react-native-unistyles";
import type { BuiltinFilePanelProps } from "../panels";

export interface PreviewProps extends Pick<BuiltinFilePanelProps, "file"> {
  live: boolean;
}

export const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  failure: { flex: 1, justifyContent: "center", alignItems: "center" },
  controls: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    alignItems: "center",
    gap: theme.spacing[2],
    padding: theme.spacing[2],
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    padding: theme.spacing[2],
  },
  filename: { flex: 1, fontSize: theme.fontSize.sm, color: theme.colors.foreground },
  size: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  notice: {
    padding: theme.spacing[2],
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    textAlign: "center",
  },
}));
