import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { useAppActivelyVisible } from "@/hooks/use-app-visible";
import { useAppSettings } from "@/hooks/use-settings";
import { useStableEvent } from "@/hooks/use-stable-event";
import { formatFileSize } from "@/utils/format-file-size";
import { useDiskPreview } from "./disk-preview";
import { DocumentFrame } from "./document-frame";
import { FilePanelLoading } from "./loading";
import { mediaType } from "./media-type";
import type { BuiltinFilePanelProps } from "./panels";
import { PreviewDownload } from "./preview-download";

const keepBytes = (bytes: Uint8Array) => bytes;
const playerStyle = { width: "100%", height: "100%", minHeight: 0, flex: 1 };

export function MediaPanel(props: BuiltinFilePanelProps) {
  const { t } = useTranslation();
  const { file } = props;
  const { settings } = useAppSettings();
  const { value, error } = useDiskPreview(
    file,
    64 * 1024 * 1024,
    keepBytes,
    settings.artifactsEnabled && settings.liveArtifactsEnabled,
  );
  const type = value && mediaType(file.extension, value, file.mimeType);
  let content;
  if (error || (value && !type)) {
    content = (
      <Text style={styles.label}>
        {error === "large"
          ? t("panels.file.tooLargeToDisplay")
          : t("panels.file.binaryPreviewUnavailable")}
      </Text>
    );
  } else if (value && type) {
    content = <LocalMedia bytes={value} type={type} name={file.name} />;
  } else {
    content = <FilePanelLoading />;
  }
  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        <Text style={styles.label}>{formatFileSize(file.size)}</Text>
        <PreviewDownload {...props} />
      </View>
      {content}
    </View>
  );
}

function LocalMedia({ bytes, type, name }: { bytes: Uint8Array; type: string; name: string }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState("");
  const active = useRetainedPanelActive();
  const visible = useAppActivelyVisible();
  const player = useRef<HTMLMediaElement | null>(null);
  const attachPlayer = useStableEvent((element: HTMLMediaElement | null) => {
    player.current = element;
  });
  const handleError = useStableEvent(() => setFailed(url));
  useEffect(() => {
    const local = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [bytes, type]);
  useEffect(() => {
    if (!active || !visible) player.current?.pause();
  }, [active, visible]);
  if (!url) return <FilePanelLoading />;
  if (failed === url)
    return <Text style={styles.label}>{t("panels.file.binaryPreviewUnavailable")}</Text>;
  if (type === "application/pdf") return <DocumentFrame url={url} testID="file-pdf-preview" />;
  const Element = type.startsWith("audio/") ? "audio" : "video";
  return (
    <Element
      key={url}
      controls
      preload="metadata"
      playsInline
      aria-label={name}
      ref={attachPlayer}
      src={url}
      style={playerStyle}
      onError={handleError}
    />
  );
}

const styles = StyleSheet.create((theme) => ({
  container: { flex: 1, minHeight: 0 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: theme.spacing[2],
  },
  label: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted, textAlign: "center" },
}));
