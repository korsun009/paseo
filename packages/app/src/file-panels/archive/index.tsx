import { useEffect, useState } from "react";
import { FlatList, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { useAppSettings } from "@/hooks/use-settings";
import { formatFileSize } from "@/utils/format-file-size";
import { useDiskPreview } from "../disk-preview";
import { FilePanelLoading } from "../loading";
import type { BuiltinFilePanelProps } from "../panels";
import { PreviewDownload } from "../preview-download";
import { previewArchive, type Row } from "./preview";
import { ArchiveLimit, MAX_ARCHIVE_BYTES } from "./zip";

export function ArchivePanel(props: BuiltinFilePanelProps) {
  const { t } = useTranslation();
  const { settings } = useAppSettings();
  const { file } = props;
  const supported = ["zip", "docx", "xlsx", "pptx"].includes(file.extension);
  const enabled = supported && settings.artifactsEnabled;
  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        <Text style={styles.label} numberOfLines={1}>
          {file.name}
        </Text>
        <Text style={styles.label}>{formatFileSize(file.size)}</Text>
        <PreviewDownload {...props} />
      </View>
      <View style={styles.container}>
        {enabled ? (
          <Contents file={file} live={settings.liveArtifactsEnabled} />
        ) : (
          <Text style={styles.notice}>{t("panels.file.binaryPreviewUnavailable")}</Text>
        )}
      </View>
    </View>
  );
}

interface Result {
  file: BuiltinFilePanelProps["file"];
  rows?: Row[];
  error?: "large" | "failed";
}

function keepBytes(bytes: Uint8Array) {
  return bytes;
}

function Contents({ file, live }: Pick<BuiltinFilePanelProps, "file"> & { live: boolean }) {
  const { t } = useTranslation();
  const { value, error } = useDiskPreview(file, MAX_ARCHIVE_BYTES, keepBytes, live);
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!value) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(bytes: Uint8Array) {
      try {
        const rows = await previewArchive(bytes, file.extension, signal);
        if (!signal.aborted) setResult({ file, rows });
      } catch (reason) {
        if (signal.aborted) return;
        const code = reason instanceof ArchiveLimit ? "large" : "failed";
        setResult((old) => ({
          file,
          error: code,
          rows: old?.file === file ? old.rows : undefined,
        }));
      }
    }
    void load(value);
    return () => controller.abort();
  }, [value, file]);

  const current = result?.file === file ? result : undefined;
  const failure = error ?? current?.error;
  const rows = current?.rows;
  if (!rows && !failure) return <FilePanelLoading />;
  if (!rows) {
    const message =
      failure === "large"
        ? t("panels.file.tooLargeToDisplay")
        : t("panels.file.binaryPreviewUnavailable");
    return <Text style={styles.notice}>{message}</Text>;
  }
  return (
    <>
      {failure && (
        <Text style={styles.notice}>
          {t("panels.file.archive.stale", {
            defaultValue: "Could not refresh. Showing the previous preview.",
          })}
        </Text>
      )}
      {file.extension !== "zip" && (
        <Text style={styles.notice}>
          {t("panels.file.archive.textOnly", {
            defaultValue: "Text and saved values only. Formatting and images are omitted.",
          })}
        </Text>
      )}
      {rows.length === 0 && (
        <Text style={styles.notice}>
          {t("panels.file.archive.empty", { defaultValue: "No items to preview." })}
        </Text>
      )}
      <FlatList data={rows} renderItem={renderRow} keyExtractor={rowKey} />
    </>
  );
}

function rowKey(_: Row, index: number) {
  return String(index);
}

function renderRow({ item }: { item: Row }) {
  return <ArchiveRow row={item} />;
}

function ArchiveRow({ row }: { row: Row }) {
  const { t } = useTranslation();
  switch (row.kind) {
    case "entry":
      return (
        <View style={styles.row}>
          <Text selectable style={styles.path}>
            {row.path}
          </Text>
          {!row.path.endsWith("/") && <Text style={styles.label}>{formatFileSize(row.size)}</Text>}
        </View>
      );
    case "sheet":
      return (
        <Text selectable style={styles.heading}>
          {row.name}
        </Text>
      );
    case "slide":
      return (
        <Text style={styles.heading}>
          {t("panels.file.archive.slide", { defaultValue: "Slide {{number}}", number: row.index })}
        </Text>
      );
    case "cell":
      return (
        <View style={styles.row}>
          <Text selectable style={styles.address}>
            {row.address}
          </Text>
          <Text selectable style={styles.path}>
            {row.text}
          </Text>
        </View>
      );
    case "text":
      return (
        <Text selectable style={styles.paragraph}>
          {row.text}
        </Text>
      );
  }
}

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: theme.spacing[2],
    gap: theme.spacing[2],
  },
  label: { flexShrink: 1, fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  notice: {
    padding: theme.spacing[2],
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
  },
  row: {
    flexDirection: "row",
    gap: theme.spacing[3],
    padding: theme.spacing[2],
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
  },
  address: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
    color: theme.colors.foregroundMuted,
  },
  path: { flex: 1, fontSize: theme.fontSize.base, color: theme.colors.foreground },
  paragraph: {
    padding: theme.spacing[3],
    fontSize: theme.fontSize.base,
    color: theme.colors.foreground,
  },
  heading: {
    padding: theme.spacing[3],
    fontSize: theme.fontSize.base,
    backgroundColor: theme.colors.surface1,
    color: theme.colors.foreground,
  },
}));
