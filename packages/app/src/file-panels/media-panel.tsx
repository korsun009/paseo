import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { WebView } from "react-native-webview";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { Button } from "@/components/ui/button";
import { useAppActivelyVisible } from "@/hooks/use-app-visible";
import { useAppSettings } from "@/hooks/use-settings";
import { useStableEvent } from "@/hooks/use-stable-event";
import { formatFileSize } from "@/utils/format-file-size";
import { useDiskPreview } from "./disk-preview";
import { useHtmlPreviewNavigationGuard } from "./html-preview-navigation";
import { FilePanelLoading } from "./loading";
import { MAX_NATIVE_MEDIA_BYTES, nativeMediaSource } from "./native-media";
import type { BuiltinFilePanelProps } from "./panels";
import { PdfPreview } from "./pdf-preview";
import { PreviewDownload } from "./preview-download";

export function MediaPanel(props: BuiltinFilePanelProps) {
  const { settings } = useAppSettings();
  if (props.file.extension === "pdf") return <PdfPreview {...props} />;
  if (!settings.artifactsEnabled) return <PreviewDownload {...props} />;
  return <MediaPreview key={props.file.path} panel={props} live={settings.liveArtifactsEnabled} />;
}

function MediaPreview({ panel, live }: { panel: BuiltinFilePanelProps; live: boolean }) {
  const { t } = useTranslation();
  const { file } = panel;
  const { extension } = file;
  const active = useRetainedPanelActive();
  const visible = useAppActivelyVisible();
  const [paused, setPaused] = useState(false);
  const togglePause = useStableEvent(() => setPaused((current) => !current));
  const revision = useRef(0);
  const decode = useCallback(
    (bytes: Uint8Array) => ({
      source: nativeMediaSource(extension, bytes),
      size: bytes.byteLength,
      id: ++revision.current,
    }),
    [extension],
  );
  const { value, error, refresh } = useDiskPreview(
    file,
    MAX_NATIVE_MEDIA_BYTES,
    decode,
    live && !paused && active && visible,
  );

  // With page JS off, removing the WebView stops playback even on retained tabs.
  // Keep the frozen snapshot so hiding a paused tab never advances its version.
  let content;
  if (value) {
    if (active && visible) content = <Player key={value.id} source={value.source} />;
  } else if (error) {
    content = (
      <Text style={styles.notice}>
        {error === "large"
          ? t("panels.file.tooLargeToDisplay")
          : t("panels.file.failedToLoadPreview")}
      </Text>
    );
  } else {
    content = <FilePanelLoading />;
  }
  return (
    <View style={styles.container}>
      <View style={styles.row}>
        <Text style={styles.filename} numberOfLines={1}>
          {file.name}
        </Text>
        <Text style={styles.size}>{formatFileSize(value?.size ?? file.size)}</Text>
        <PreviewDownload {...panel} />
      </View>
      <View style={styles.row}>
        {live && (
          <Button size="sm" variant="ghost" onPress={togglePause}>
            {paused ? t("panels.file.artifacts.resume") : t("panels.file.artifacts.pause")}
          </Button>
        )}
        <Button size="sm" variant="ghost" onPress={refresh}>
          {t("panels.file.editor.reload")}
        </Button>
      </View>
      {value && error && (
        <Text style={styles.notice}>
          {t("panels.file.media.stale", {
            defaultValue: "Could not refresh. Showing the previous preview.",
          })}
        </Text>
      )}
      <View style={styles.container}>{content}</View>
    </View>
  );
}

// Route every scheme through the guard. Otherwise react-native-webview sends
// non-whitelisted URLs to the system browser.
const originWhitelist = ["*"];

function Player({ source }: { source: ReturnType<typeof nativeMediaSource> }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const handleError = useStableEvent(() => setFailed(true));
  const allowInitialDocument = useHtmlPreviewNavigationGuard(source.html);
  if (failed) return <Text style={styles.notice}>{t("panels.file.failedToLoadPreview")}</Text>;

  // Android's incognito mode clears cookies and cache for unrelated WebViews.
  return (
    <View style={styles.container}>
      <WebView
        testID="file-media-preview"
        style={styles.player}
        source={source}
        originWhitelist={originWhitelist}
        onShouldStartLoadWithRequest={allowInitialDocument}
        javaScriptEnabled={false}
        javaScriptCanOpenWindowsAutomatically={false}
        setSupportMultipleWindows={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        mixedContentMode="never"
        geolocationEnabled={false}
        mediaCapturePermissionGrantType="deny"
        domStorageEnabled={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        cacheEnabled={false}
        incognito={Platform.OS === "ios"}
        allowsLinkPreview={false}
        mediaPlaybackRequiresUserAction
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        allowsAirPlayForMediaPlayback={false}
        allowsPictureInPictureMediaPlayback={false}
        scrollEnabled={false}
        onError={handleError}
        onLoadSubResourceError={handleError}
        onRenderProcessGone={handleError}
        onContentProcessDidTerminate={handleError}
      />
      <Text style={styles.notice}>
        {t("panels.file.media.playbackHint", {
          defaultValue: "If playback fails, download the file to open it in another player.",
        })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing[1],
    paddingHorizontal: theme.spacing[2],
    paddingVertical: theme.spacing[1],
  },
  filename: { flex: 1, fontSize: theme.fontSize.sm, color: theme.colors.foreground },
  size: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  player: { flex: 1, backgroundColor: "transparent" },
  notice: {
    padding: theme.spacing[2],
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundMuted,
    textAlign: "center",
  },
}));
