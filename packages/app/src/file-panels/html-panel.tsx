import { useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { isWeb } from "@/constants/platform";
import { useAppSettings } from "@/hooks/use-settings";
import { useStableEvent } from "@/hooks/use-stable-event";
import { confirmDialog } from "@/utils/confirm-dialog";
import { decodeUtf8 } from "@/utils/decode-utf8";
import { useDiskPreview } from "./disk-preview";
import { FileHtmlPreview } from "./html-preview";
import { FilePanelLoading } from "./loading";
import type { BuiltinFilePanelProps } from "./panels";
import { PreviewDownload } from "./preview-download";
import { TextFilePanel, type TextFilePreviewProps } from "./source/panel";
import { selectSourcePresentation } from "./source/readonly/presentation";
import { TextFileToolbar, type TextFileView } from "./source/toolbar";

const htmlBudget = (isWeb ? 64 : 12) * 1024 * 1024;

export function HtmlPanel(props: BuiltinFilePanelProps) {
  const [openedSource, setOpenedSource] = useState(Boolean(props.params.lineStart));
  const openSource = useStableEvent(() => setOpenedSource(true));
  if (props.params.lineStart && !openedSource) setOpenedSource(true);
  // Once Source has been opened, the editor owns the draft and conflict handling.
  if (openedSource && selectSourcePresentation({ size: props.file.size }) !== "unsupported") {
    return <TextFilePanel {...props} preview={BufferPreview} initialView="source" />;
  }
  return <DiskHtml {...props} openSource={openSource} />;
}

function DiskHtml(props: BuiltinFilePanelProps & { openSource(): void }) {
  const { t } = useTranslation();
  const { settings } = useAppSettings();
  const [paused, setPaused] = useState(false);
  const [source, setSource] = useState(Boolean(props.params.lineStart));
  const live = settings.artifactsEnabled && settings.liveArtifactsEnabled;
  const preview = useDiskPreview(props.file, htmlBudget, decodeUtf8, live && !paused);
  const large = selectSourcePresentation({ size: props.file.size }) === "unsupported";
  const changeView = useStableEvent((view: TextFileView) => {
    if (view === "source" && !large) props.openSource();
    else setSource(view === "source");
  });
  const togglePause = useStableEvent(() => setPaused((current) => !current));
  let content;
  if (preview.value === undefined) {
    content = preview.error ? null : <FilePanelLoading />;
  } else if (source) {
    content = <LargeSource text={preview.value} panel={props} />;
  } else {
    content = (
      <HtmlViewer
        text={preview.value}
        refresh={preview.refresh}
        paused={paused}
        togglePause={live ? togglePause : undefined}
      />
    );
  }
  return (
    <View style={styles.container}>
      <TextFileToolbar
        size={props.file.size}
        view={source ? "source" : "preview"}
        onViewChange={changeView}
      />
      {preview.error ? (
        <View style={styles.row}>
          <Text style={styles.notice}>
            {preview.error === "large"
              ? t("panels.file.tooLargeToDisplay")
              : t("panels.file.failedToLoad")}
          </Text>
          <Button size="sm" variant="outline" onPress={preview.refresh}>
            {t("common.actions.retry")}
          </Button>
          <PreviewDownload {...props} />
        </View>
      ) : null}
      {content}
    </View>
  );
}

// Never split a large document into an array of lines just to inspect a page.
function LargeSource({ text, panel }: { text: string; panel: BuiltinFilePanelProps }) {
  const [page, setPage] = useState(0);
  const chunk = 16_384;
  const pages = Math.max(1, Math.ceil(text.length / chunk));
  const index = Math.min(page, pages - 1);
  const previousPage = useStableEvent(() => setPage(index - 1));
  const nextPage = useStableEvent(() => setPage(index + 1));
  const boundary = (offset: number) => {
    const code = text.charCodeAt(offset);
    return code >= 0xdc00 && code <= 0xdfff ? offset - 1 : offset;
  };
  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Button size="sm" disabled={!index} onPress={previousPage}>
          ‹
        </Button>
        <Text style={styles.notice}>
          {index + 1} / {pages}
        </Text>
        <Button size="sm" disabled={index + 1 >= pages} onPress={nextPage}>
          ›
        </Button>
        <PreviewDownload {...panel} />
      </View>
      <ScrollView key={index}>
        <Text selectable style={styles.code}>
          {text.slice(boundary(index * chunk), boundary((index + 1) * chunk))}
        </Text>
      </ScrollView>
    </View>
  );
}

function BufferPreview({ text }: TextFilePreviewProps) {
  return <HtmlViewer text={text} />;
}

const widths = [undefined, 390, 768] as const;

export function HtmlViewer({
  text,
  refresh,
  paused,
  togglePause,
}: {
  text: string;
  refresh?: () => void;
  paused?: boolean;
  togglePause?: () => void;
}) {
  const { t } = useTranslation();
  const [widthIndex, setWidthIndex] = useState(0);
  const [reload, setReload] = useState(0);
  // A delayed confirmation cannot authorize replacement content, even if an
  // earlier document is restored later. Never remember trust by path.
  const active = useRetainedPanelActive();
  const version = useMemo(() => ({ text, active, token: Symbol() }), [text, active]);
  const [approved, setApproved] = useState<symbol | null>(null);
  const trusted = active && approved === version.token;
  const run = t("panels.file.artifacts.run", { defaultValue: "Run scripts" });
  const toggleScripts = async () => {
    if (trusted) {
      setApproved(null);
      return;
    }
    const ok = await confirmDialog({
      title: run,
      message: t("panels.file.artifacts.trust", {
        defaultValue:
          "Only run scripts in a document you trust. The isolated page can navigate to external sites and disclose its contents.",
      }),
      confirmLabel: run,
      cancelLabel: t("common.actions.cancel"),
    });
    if (ok) setApproved(version.token);
  };
  const width = widths[widthIndex];
  const handleReload = useStableEvent(() => {
    setApproved(null);
    setReload((n) => n + 1);
    refresh?.();
  });
  const cycleWidth = useStableEvent(() => setWidthIndex((i) => (i + 1) % widths.length));
  const handleScripts = useStableEvent(() => void toggleScripts());
  return (
    <View style={styles.container}>
      <View style={styles.row}>
        {togglePause && (
          <Button variant="ghost" size="sm" onPress={togglePause}>
            {paused
              ? t("panels.file.artifacts.resume", { defaultValue: "Resume updates" })
              : t("panels.file.artifacts.pause", { defaultValue: "Pause updates" })}
          </Button>
        )}
        <Button size="sm" variant="ghost" onPress={handleReload}>
          {t("panels.file.editor.reload")}
        </Button>
        <Button size="sm" variant="outline" onPress={cycleWidth}>
          {width ? width + " px" : t("panels.file.artifacts.fit", { defaultValue: "Fit width" })}
        </Button>
        <Button size="sm" variant="outline" onPress={handleScripts}>
          {trusted ? t("panels.file.artifacts.stop", { defaultValue: "Stop scripts" }) : run}
        </Button>
      </View>
      <View style={[styles.page, { width: width ?? "100%" }]}>
        <FileHtmlPreview key={reload} html={text} trusted={trusted} testID="file-html-preview" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  page: { flex: 1, minHeight: 0, maxWidth: "100%", alignSelf: "center" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[1],
    padding: theme.spacing[2],
  },
  notice: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  code: {
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
    padding: theme.spacing[2],
  },
}));
