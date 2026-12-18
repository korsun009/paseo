import { createContext, useContext, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { MarkdownRenderer } from "@/components/markdown/renderer";
import { PressHighlight } from "@/components/ui/press-highlight";
import { Button } from "@/components/ui/button";
import { useStableEvent } from "@/hooks/use-stable-event";
import { HtmlViewer } from "@/file-panels/html-panel";
import { FileHtmlPreview } from "@/file-panels/html-preview";
import { useIsCompactFormFactor } from "@/constants/layout";
import type { AssistantMessageItem } from "@/types/stream";
import { ArtifactAnnotation, useVisitedArtifact } from "./annotation";
import { createAssistantImageOccurrenceKey } from "@/assistant-image/acquisition-cache";
import type { Artifact } from "./model";

interface GalleryProps {
  origin?: AssistantMessageItem;
  pending?: boolean;
  files: readonly Artifact[];
  client: DaemonClient | null;
  agentId: string;
  serverId: string;
  workspaceRoot: string;
  timestamp: number;
  onOpen(path: string): void;
}

export const CompactPreview = createContext<{
  path: string;
  sourceId: string;
  dismiss: () => void;
} | null>(null);

const PAGE_SIZE = 3;

function imageMarkdown(path: string) {
  const source = path
    .split("/")
    .map((segment) => encodeURIComponent(segment).replaceAll("(", "%28").replaceAll(")", "%29"))
    .join("/");
  return "![](" + source + ")";
}

function Snapshots({ html, previous }: { html: string; previous?: string }) {
  const { t } = useTranslation();
  const compact = useIsCompactFormFactor();
  const [compare, setCompare] = useState(false);
  const toggle = useStableEvent(() => setCompare((value) => !value));
  return (
    <>
      {previous ? (
        <Button size="sm" variant="ghost" onPress={toggle}>
          {compare ? t("annotations.less") : t("settings.appearance.artifacts.compare")}
        </Button>
      ) : null}
      {previous && compare ? (
        <View style={compact ? styles.stack : styles.pair}>
          <View style={styles.column}>
            <Text style={styles.caption}>
              {t("settings.appearance.artifacts.previousSnapshot")}
            </Text>
            <FileHtmlPreview html={previous} />
          </View>
          <View style={styles.column}>
            <Text style={styles.caption}>{t("settings.appearance.artifacts.snapshot")}</Text>
            <FileHtmlPreview html={html} />
          </View>
        </View>
      ) : (
        <View style={styles.preview}>
          <HtmlViewer text={html} />
        </View>
      )}
    </>
  );
}

function ResultCard({ file, context }: { file: Artifact; context: GalleryProps }) {
  const { t } = useTranslation();
  const visited = useVisitedArtifact(context.origin);
  const previewTarget = useContext(CompactPreview);
  const auto = previewTarget?.sourceId === file.sourceId && previewTarget.path === file.path;
  const [manual, setManual] = useState<boolean | null>(null);
  const expanded = manual ?? auto;
  const title = file.path.split("/").at(-1) ?? file.path;
  const toggle = useStableEvent(() => {
    if (auto) previewTarget.dismiss();
    setManual(!expanded);
  });
  const open = useStableEvent(() => {
    if (file.inline) toggle();
    else context.onOpen(file.path);
  });
  const preview = expanded ? t("annotations.less") : t("settings.appearance.artifacts.preview");
  const action = file.inline ? preview : t("settings.appearance.artifacts.open");
  return (
    <View style={styles.card}>
      {file.image ? (
        <MarkdownRenderer
          text={imageMarkdown(file.path)}
          occurrenceKey={createAssistantImageOccurrenceKey({
            agentId: context.agentId,
            itemId: JSON.stringify(["artifact", file.sourceId, file.path]),
          })}
          client={context.client}
          serverId={context.serverId}
          workspaceRoot={context.workspaceRoot}
          itemTimestampMs={context.timestamp}
        />
      ) : null}
      <PressHighlight
        accessibilityRole="button"
        accessibilityLabel={action + ": " + file.path}
        onPress={open}
        style={styles.row}
      >
        {!file.inline && (
          <Text style={styles.extension}>{title.split(".").at(-1)?.toUpperCase()}</Text>
        )}
        <View style={styles.body}>
          <Text numberOfLines={1} ellipsizeMode="middle" style={styles.name}>
            {title}
          </Text>
          {!file.inline && (
            <Text numberOfLines={1} ellipsizeMode="middle" style={styles.caption}>
              {t("settings.appearance.artifacts.current")} · {file.path}
            </Text>
          )}
        </View>
        <Text style={styles.action}>
          {action}
          {file.inline ? "" : " ↗"}
        </Text>
      </PressHighlight>
      {file.html && !file.inline ? (
        <Button variant="ghost" size="sm" onPress={toggle}>
          {t("settings.appearance.artifacts.snapshot") + " · " + preview}
        </Button>
      ) : null}
      {file.html && expanded ? <Snapshots html={file.html} previous={file.previousHtml} /> : null}
      <ArtifactAnnotation origin={context.origin} file={file} visited={visited} />
    </View>
  );
}

export function ArtifactGallery(props: GalleryProps) {
  const { t } = useTranslation();
  const [count, setLimit] = useState(PAGE_SIZE);
  const visited = useVisitedArtifact(props.origin);
  const index = props.files.findIndex(
    (f) => f.sourceId === visited?.artifact?.sourceId && f.path === visited.artifact.path,
  );
  const limit = Math.max(count, index + 1);
  const showMore = useStableEvent(() => setLimit(limit + PAGE_SIZE));
  return (
    <View style={styles.gallery}>
      {props.pending ? (
        <Text style={styles.caption} accessibilityLiveRegion="polite">
          {t("settings.appearance.artifacts.generating")}
        </Text>
      ) : null}
      {props.files.slice(0, limit).map((file) => (
        <ResultCard key={JSON.stringify([file.sourceId, file.path])} file={file} context={props} />
      ))}
      {props.files.length > limit ? (
        <Button size="sm" variant="ghost" onPress={showMore}>
          {t("settings.appearance.artifacts.more")} ({props.files.length - limit})
        </Button>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  gallery: { gap: theme.spacing[2], paddingVertical: theme.spacing[2] },
  card: {
    borderRadius: theme.borderRadius.md,
    borderColor: theme.colors.border,
    borderWidth: 1,
    overflow: "hidden",
  },
  preview: { height: 320 },
  column: { flex: 1, minWidth: 0, gap: theme.spacing[1] },
  stack: { height: 520, gap: theme.spacing[2], padding: theme.spacing[2] },
  pair: { flexDirection: "row", height: 360, gap: theme.spacing[2], padding: theme.spacing[2] },
  row: {
    flexDirection: "row",
    alignItems: "center",
    padding: theme.spacing[3],
    gap: theme.spacing[3],
  },
  extension: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    fontWeight: "600",
  },
  body: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: theme.fontSize.base, color: theme.colors.foreground, fontWeight: "500" },
  caption: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  action: { fontSize: theme.fontSize.sm, color: theme.colors.foreground, flexShrink: 1 },
}));
