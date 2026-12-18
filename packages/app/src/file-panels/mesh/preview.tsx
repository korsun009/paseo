import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import Pause from "lucide-react-native/icons/pause";
import Play from "lucide-react-native/icons/play";
import Refresh from "lucide-react-native/icons/refresh-cw";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { Button } from "@/components/ui/button";
import { useAppVisible } from "@/hooks/use-app-visible";
import { useStableEvent } from "@/hooks/use-stable-event";
import { useDiskPreview } from "../disk-preview";
import { FilePanelLoading } from "../loading";
import { decodeMesh, MAX_MESH_BYTES } from "./decode";
import { styles, type PreviewProps } from "./styles";

type Renderer = typeof import("./viewport.native");

function useRenderer(enabled: boolean) {
  const [renderer, setRenderer] = useState<Renderer | null>();
  useEffect(() => {
    if (!enabled || renderer !== undefined) return;
    let cancelled = false;
    async function load() {
      try {
        const viewport = await import("./viewport.native");
        if (!cancelled) setRenderer(viewport);
      } catch {
        if (!cancelled) setRenderer(null);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [enabled, renderer]);
  return { renderer, retry: () => setRenderer(undefined) };
}

export function Preview({ file, live }: PreviewProps) {
  const { t } = useTranslation();
  const panelActive = useRetainedPanelActive();
  const visible = useAppVisible();
  const active = panelActive && visible;
  const [paused, setPaused] = useState(false);
  const togglePause = useStableEvent(() => setPaused((current) => !current));
  const { extension } = file;
  const decode = useCallback((bytes: Uint8Array) => decodeMesh(bytes, extension), [extension]);
  const { value, error, refresh } = useDiskPreview(
    file,
    MAX_MESH_BYTES,
    decode,
    live && !paused && active,
  );
  const { renderer, retry } = useRenderer(active && Boolean(value));

  if ((!value && error) || renderer === null) {
    return (
      <View style={styles.failure}>
        <Text style={styles.notice}>
          {error === "large"
            ? t("panels.file.tooLargeToDisplay")
            : t("panels.file.binaryPreviewUnavailable")}
        </Text>
        <Button variant="outline" size="sm" onPress={renderer === null ? retry : refresh}>
          {t("common.actions.retry")}
        </Button>
      </View>
    );
  }
  if (!value || !renderer) return <FilePanelLoading />;
  const { Viewport } = renderer;
  return (
    <View style={styles.container}>
      {error && <Text style={styles.notice}>{t("panels.file.mesh.stale")}</Text>}
      {extension !== "stl" && <Text style={styles.notice}>{t("panels.file.mesh.geometry")}</Text>}
      <Viewport key={file.path} vertices={value} active={active}>
        {live && (
          <Button
            variant="ghost"
            size="sm"
            leftIcon={paused ? Play : Pause}
            accessibilityLabel={
              paused ? t("panels.file.artifacts.resume") : t("panels.file.artifacts.pause")
            }
            onPress={togglePause}
          />
        )}
        <Button
          variant="ghost"
          size="sm"
          leftIcon={Refresh}
          accessibilityLabel={t("panels.file.editor.reload")}
          onPress={refresh}
        />
      </Viewport>
    </View>
  );
}
