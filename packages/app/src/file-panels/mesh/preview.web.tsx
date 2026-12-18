import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import ZoomIn from "lucide-react-native/icons/zoom-in";
import ZoomOut from "lucide-react-native/icons/zoom-out";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { Button } from "@/components/ui/button";
import { useAppVisible } from "@/hooks/use-app-visible";
import { useStableEvent } from "@/hooks/use-stable-event";
import { useDiskPreview } from "../disk-preview";
import { FilePanelLoading } from "../loading";
import { decodeMesh, MAX_MESH_BYTES } from "./decode";
import { createRaster, initialCamera, type Camera } from "./raster";
import { styles, type PreviewProps } from "./styles";

export function Preview({ file, live }: PreviewProps) {
  const { t } = useTranslation();
  const active = useRetainedPanelActive();
  const visible = useAppVisible();
  const { extension } = file;
  const decode = useCallback((bytes: Uint8Array) => decodeMesh(bytes, extension), [extension]);
  const { value, error } = useDiskPreview(file, MAX_MESH_BYTES, decode, live && active && visible);
  if (!value && !error) return <FilePanelLoading />;
  if (!value) {
    const message =
      error === "large"
        ? t("panels.file.tooLargeToDisplay")
        : t("panels.file.binaryPreviewUnavailable");
    return <Text style={styles.notice}>{message}</Text>;
  }
  return (
    <View style={styles.container}>
      {error && (
        <Text style={styles.notice}>
          {t("panels.file.mesh.stale", {
            defaultValue: "Could not refresh. Showing the previous preview.",
          })}
        </Text>
      )}
      {extension !== "stl" && (
        <Text style={styles.notice}>
          {t("panels.file.mesh.geometry", {
            defaultValue: "Mesh only, without scene transforms or materials.",
          })}
        </Text>
      )}
      <Viewport vertices={value} active={active && visible} />
    </View>
  );
}

const canvasStyle = {
  display: "block",
  flex: 1,
  width: "100%",
  minHeight: 0,
  cursor: "grab",
  touchAction: "none",
};

function zoom(camera: Camera, multiplier: number) {
  camera.zoom = Math.min(8, Math.max(0.25, camera.zoom * multiplier));
}

function Viewport({ vertices, active }: { vertices: Float32Array; active: boolean }) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);
  const camera = useRef({ ...initialCamera });
  const repaint = useRef<(() => void) | null>(null);
  const [failed, setFailed] = useState(false);
  const reset = useStableEvent(() => {
    Object.assign(camera.current, initialCamera);
    repaint.current?.();
  });
  const zoomIn = useStableEvent(() => {
    zoom(camera.current, 1.25);
    repaint.current?.();
  });
  const zoomOut = useStableEvent(() => {
    zoom(camera.current, 0.8);
    repaint.current?.();
  });

  useEffect(() => {
    const element = canvas.current;
    if (!active || !element) return;
    const context = element.getContext("2d");
    if (!context) {
      setFailed(true);
      return;
    }
    const render = createRaster();
    const view = camera.current;
    let pending = 0;
    const draw = () => {
      pending = 0;
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (!width || !height) return;
      const frame = render({ vertices, width, height, camera: view });
      if (!frame) {
        context.clearRect(0, 0, element.width, element.height);
        setFailed(true);
        return;
      }
      if (element.width !== frame.width) element.width = frame.width;
      if (element.height !== frame.height) element.height = frame.height;
      const image = new ImageData(frame.pixels, frame.width, frame.height);
      context.putImageData(image, 0, 0);
      setFailed(false);
    };
    const schedule = () => {
      if (!pending) pending = requestAnimationFrame(draw);
    };
    repaint.current = schedule;
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    const detach = bindControls(element, view, schedule);
    schedule();
    return () => {
      repaint.current = null;
      observer.disconnect();
      cancelAnimationFrame(pending);
      detach();
    };
  }, [active, vertices]);

  const hint = t("panels.file.mesh.rotate", { defaultValue: "Drag to rotate" });
  return (
    <View style={styles.container}>
      <canvas ref={canvas} aria-label={hint} style={canvasStyle} />
      <View style={styles.bar}>
        <Text style={styles.filename} numberOfLines={1}>
          {failed ? t("panels.file.binaryPreviewUnavailable") : hint}
        </Text>
        <Button
          size="sm"
          variant="ghost"
          leftIcon={ZoomOut}
          accessibilityLabel={t("message.diagram.zoomOut")}
          onPress={zoomOut}
        />
        <Button
          size="sm"
          variant="ghost"
          leftIcon={ZoomIn}
          accessibilityLabel={t("message.diagram.zoomIn")}
          onPress={zoomIn}
        />
        <Button size="sm" variant="outline" onPress={reset}>
          {t("panels.file.mesh.reset", { defaultValue: "Reset view" })}
        </Button>
      </View>
    </View>
  );
}

function bindControls(canvas: HTMLCanvasElement, camera: Camera, repaint: () => void) {
  let x = 0;
  let y = 0;
  function start(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    x = event.clientX;
    y = event.clientY;
  }
  function move(event: PointerEvent) {
    if (!event.isPrimary || !canvas.hasPointerCapture(event.pointerId)) return;
    camera.yaw += (event.clientX - x) * 0.01;
    camera.pitch += (event.clientY - y) * 0.01;
    x = event.clientX;
    y = event.clientY;
    repaint();
  }
  function wheel(event: WheelEvent) {
    event.preventDefault();
    zoom(camera, Math.exp(-Math.sign(event.deltaY) * 0.1));
    repaint();
  }
  canvas.addEventListener("pointerdown", start);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("wheel", wheel, { passive: false });
  return () => {
    canvas.removeEventListener("pointerdown", start);
    canvas.removeEventListener("pointermove", move);
    canvas.removeEventListener("wheel", wheel);
  };
}
