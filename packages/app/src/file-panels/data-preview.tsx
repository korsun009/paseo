import { useMemo, useState } from "react";
import { FlatList, ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { SearchField } from "@/components/ui/search-field";
import { previewRows } from "./data-rows";
import { filePanelExtension } from "./resolve";
import type { TextFilePreviewProps } from "./source/panel";

interface DataRow {
  key: string;
  cells: { address: string; value: string }[];
}

function renderRow({ item }: { item: DataRow }) {
  return (
    <View style={styles.row}>
      {item.cells.map(({ address, value }) => (
        <Text key={address} selectable numberOfLines={3} style={styles.cell}>
          {value.length > 512 ? value.slice(0, 511) + "…" : value}
        </Text>
      ))}
    </View>
  );
}

export function DataPreview({ text, params }: TextFilePreviewProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const data = useMemo(
    () => previewRows(text, filePanelExtension(params.path)),
    [text, params.path],
  );
  // Source coordinates stay stable when filtering and distinguish repeated values.
  const records = useMemo(
    () =>
      data?.rows.map((cells, row) => ({
        key: String(row),
        cells: cells.map((value, column) => ({ address: `${row}:${column}`, value })),
      })),
    [data],
  );
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle
      ? records?.filter(({ cells }) =>
          cells.some(({ value }) => value.toLowerCase().includes(needle)),
        )
      : records;
  }, [records, query]);
  const search = t("panels.file.artifacts.filter", { defaultValue: "Filter rows" });
  if (!data || (!data.rows.length && data.truncated)) {
    return (
      <Text style={styles.notice}>
        {t("panels.file.artifacts.sourceHint", {
          defaultValue: "Preview unavailable. Open Source to inspect this file.",
        })}
      </Text>
    );
  }
  return (
    <View style={styles.container}>
      <View style={styles.input}>
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder={search}
          clearAccessibilityLabel={t("workspace.fileExplorer.filter.clear")}
          fullWidth
        />
      </View>
      {data.truncated && (
        <Text style={styles.notice}>
          {t("panels.file.artifacts.sample", {
            defaultValue: "Sample only. Open Source for the full file.",
          })}
        </Text>
      )}
      <ScrollView horizontal contentContainerStyle={styles.table}>
        <FlatList data={rows} renderItem={renderRow} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  input: {
    padding: theme.spacing[3],
  },
  notice: {
    padding: theme.spacing[2],
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  table: { flexGrow: 1 },
  row: { flexDirection: "row" },
  cell: {
    width: 184,
    padding: theme.spacing[2],
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
    borderColor: theme.colors.border,
    borderWidth: 1,
  },
}));
