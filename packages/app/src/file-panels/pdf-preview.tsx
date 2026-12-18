import { requireNativeViewManager, requireOptionalNativeModule } from "expo-modules-core";
import ChevronLeft from "lucide-react-native/icons/chevron-left";
import ChevronRight from "lucide-react-native/icons/chevron-right";
import ZoomIn from "lucide-react-native/icons/zoom-in";
import ZoomOut from "lucide-react-native/icons/zoom-out";
import { useCallback, useEffect, useMemo, useReducer, useRef, type Ref } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View, type ViewProps } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { Button } from "@/components/ui/button";
import { useAppVisible } from "@/hooks/use-app-visible";
import { useAppSettings } from "@/hooks/use-settings";
import { formatFileSize } from "@/utils/format-file-size";
import { useDiskPreview } from "./disk-preview";
import { FilePanelLoading } from "./loading";
import type { BuiltinFilePanelProps } from "./panels";
import {
  initialPdfState,
  MAX_PDF_BYTES,
  pdfCanvas,
  pdfReader,
  pdfSource,
  pdfViewport,
} from "./pdf-reader";
import { PreviewDownload } from "./preview-download";

interface PdfHandle {
  loadPdf(bytes: Uint8Array): Promise<void>;
}

interface NativePdfProps extends ViewProps {
  ref?: Ref<PdfHandle>;
  pageIndex: number;
  onPageResult(event: {
    nativeEvent: { page: number; count: number; width: number; height: number };
  }): void;
}

const NativePdf = requireOptionalNativeModule("PaseoPdf")
  ? requireNativeViewManager<NativePdfProps>("PaseoPdf")
  : null;

export function PdfPreview(props: BuiltinFilePanelProps) {
  const { t } = useTranslation();
  const { file } = props;
  const { settings } = useAppSettings();
  const active = useRetainedPanelActive();
  const visible = useAppVisible();
  const enabled = settings.artifactsEnabled && file.extension === "pdf" && NativePdf !== null;
  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        <Text style={styles.name} numberOfLines={1}>
          {file.name}
        </Text>
        <Text style={styles.label}>{formatFileSize(file.size)}</Text>
        <PreviewDownload {...props} />
      </View>
      <View style={styles.container}>
        {!enabled && <Text style={styles.notice}>{t("panels.file.binaryPreviewUnavailable")}</Text>}
        {enabled && active && visible ? (
          <Document file={file} live={settings.liveArtifactsEnabled} />
        ) : null}
      </View>
    </View>
  );
}

function Document({ file, live }: Pick<BuiltinFilePanelProps, "file"> & { live: boolean }) {
  const { t } = useTranslation();
  const { extension, mimeType } = file;
  const decode = useCallback(
    (bytes: Uint8Array) => pdfSource(extension, mimeType, bytes),
    [extension, mimeType],
  );
  const { value, error, refresh } = useDiskPreview(file, MAX_PDF_BYTES, decode, live);
  if (!value && !error) return <FilePanelLoading />;
  if (!value) return <Unavailable large={error === "large"} retry={refresh} />;
  return (
    <>
      {error && (
        <Text style={styles.notice}>
          {t("panels.file.pdf.stale", {
            defaultValue: "Could not refresh. Showing the previous preview.",
          })}
        </Text>
      )}
      <Reader key={value.id} bytes={value.bytes} retry={refresh} />
    </>
  );
}

function Unavailable({ large, retry }: { large?: boolean; retry: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.failure}>
      <Text style={styles.notice}>
        {large
          ? t("panels.file.tooLargeToDisplay")
          : t("panels.file.pdf.unavailable", {
              defaultValue:
                "Cannot preview this PDF. It may be damaged, locked or over the preview limits.",
            })}
      </Text>
      <Button variant="ghost" onPress={retry}>
        {t("common.actions.retry")}
      </Button>
    </View>
  );
}

function Reader({ bytes, retry }: { bytes: Uint8Array; retry: () => void }) {
  const { t } = useTranslation();
  const view = useRef<PdfHandle>(null);
  const [{ status, page, count, zoom, frame }, dispatch] = useReducer(pdfReader, initialPdfState);
  const [size, resize] = useReducer(pdfViewport, { width: 1, height: 1 });

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        if (!view.current) throw new Error("Missing PDF view");
        await view.current.loadPdf(bytes);
      } catch {
        if (active) dispatch({ type: "render", page: 0, count: 0 });
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [bytes]);

  useEffect(() => {
    if (status !== "loading") return;
    // A native parser may be stuck in a non-interruptible system call.
    const timer = setTimeout(() => dispatch({ type: "render", page, count: 0 }), 20000);
    return () => clearTimeout(timer);
  }, [page, status]);

  const canvas = useMemo(() => pdfCanvas(size, frame, zoom), [size, frame, zoom]);
  const paper = useMemo(() => ({ width: canvas.width }), [canvas.width]);
  const layout = useCallback<NonNullable<ViewProps["onLayout"]>>(
    (event) => resize(event.nativeEvent.layout),
    [],
  );
  const result = useCallback<NativePdfProps["onPageResult"]>(
    ({ nativeEvent }) =>
      dispatch({
        type: "render",
        page: nativeEvent.page,
        count: nativeEvent.count,
        frame: { width: nativeEvent.width, height: nativeEvent.height },
      }),
    [],
  );
  const previous = useCallback(() => dispatch({ type: "previous" }), []);
  const next = useCallback(() => dispatch({ type: "next" }), []);
  const zoomIn = useCallback(() => dispatch({ type: "zoomIn" }), []);
  const zoomOut = useCallback(() => dispatch({ type: "zoomOut" }), []);
  if (!NativePdf || status === "failed") return <Unavailable retry={retry} />;
  const ready = status === "ready";
  return (
    <View style={styles.container}>
      <View style={styles.container} onLayout={layout}>
        <ScrollView horizontal nestedScrollEnabled style={styles.container}>
          <ScrollView nestedScrollEnabled style={paper}>
            <NativePdf
              ref={view}
              testID="file-pdf-preview"
              style={canvas}
              pageIndex={page}
              onPageResult={result}
            />
          </ScrollView>
        </ScrollView>
        {!ready && <FilePanelLoading />}
      </View>
      <View style={styles.controls}>
        <Button
          variant="ghost"
          size="sm"
          leftIcon={ChevronLeft}
          accessibilityLabel={t("panels.file.pdf.previous", { defaultValue: "Previous page" })}
          disabled={!ready || page === 0}
          onPress={previous}
        />
        <Text style={styles.label} accessibilityLiveRegion="polite">
          {count > 0 ? `${page + 1} / ${count}` : "…"}
        </Text>
        <Button
          variant="ghost"
          size="sm"
          leftIcon={ChevronRight}
          accessibilityLabel={t("panels.file.pdf.next", { defaultValue: "Next page" })}
          disabled={!ready || page + 1 >= count}
          onPress={next}
        />
        <Button
          variant="ghost"
          size="sm"
          leftIcon={ZoomOut}
          accessibilityLabel={t("message.diagram.zoomOut")}
          disabled={!ready || zoom <= 1}
          onPress={zoomOut}
        />
        <Text style={styles.label}>{`${zoom * 100}%`}</Text>
        <Button
          variant="ghost"
          size="sm"
          leftIcon={ZoomIn}
          accessibilityLabel={t("message.diagram.zoomIn")}
          disabled={!ready || zoom >= 3}
          onPress={zoomIn}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    padding: theme.spacing[2],
  },
  controls: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-evenly",
    paddingVertical: theme.spacing[2],
  },
  name: { flex: 1, color: theme.colors.foreground, fontSize: theme.fontSize.sm },
  label: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  failure: { alignItems: "center" },
  notice: {
    padding: theme.spacing[2],
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
    textAlign: "center",
  },
}));
