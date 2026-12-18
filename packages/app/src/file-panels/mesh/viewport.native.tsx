import {
  AlphaType,
  ColorType,
  createPicture,
  FilterMode,
  MipmapMode,
  Skia,
  SkiaPictureView,
  type SkPicture,
} from "@shopify/react-native-skia";
import ZoomIn from "lucide-react-native/icons/zoom-in";
import ZoomOut from "lucide-react-native/icons/zoom-out";
import Reset from "lucide-react-native/icons/rotate-ccw";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { Button } from "@/components/ui/button";
import { useStableEvent } from "@/hooks/use-stable-event";
import { useFileExplorerCloseGestureRef } from "@/mobile-panels/gestures";
import { useMobilePanelGestureRefs } from "@/mobile-panels/provider";
import { createFrameQueue, createMobileRaster, moveCamera, type Size } from "./mobile-view";
import { initialCamera, type Camera, type Frame } from "./raster";
import { styles } from "./styles";

interface ViewportProps {
  vertices: Float32Array;
  active: boolean;
  children: ReactNode;
}

interface SurfaceProps extends Pick<ViewportProps, "active" | "vertices"> {
  camera: RefObject<Camera>;
  repaint: RefObject<((dragging: boolean) => void) | null>;
}

function recordFrame({ pixels, width, height }: Frame, size: Size) {
  // SkData copies the RGBA buffer. The picture retains the image after the JS handles are released.
  const data = Skia.Data.fromBytes(new Uint8Array(pixels.buffer));
  try {
    const image = Skia.Image.MakeImage(
      { width, height, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Premul },
      data,
      width * 4,
    );
    if (!image) return null;
    try {
      return createPicture((canvas) => {
        canvas.scale(size.width / width, size.height / height);
        canvas.drawImageOptions(image, 0, 0, FilterMode.Linear, MipmapMode.None);
      }, size);
    } finally {
      image.dispose();
    }
  } finally {
    data.dispose();
  }
}

// Keep frame updates local to the surface so the gesture detector and controls stay idle.
function Surface({ vertices, active, camera, repaint }: SurfaceProps) {
  const { t } = useTranslation();
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [picture, setPicture] = useState<SkPicture | null>();
  const onLayout = useStableEvent(({ nativeEvent }: LayoutChangeEvent) => {
    const { width, height } = nativeEvent.layout;
    setSize((old) => (old.width === width && old.height === height ? old : { width, height }));
  });
  useLayoutEffect(() => () => picture?.dispose(), [picture]);
  useLayoutEffect(() => {
    if (!active || size.width <= 0 || size.height <= 0) {
      setPicture(undefined);
      return;
    }
    const render = createMobileRaster();
    const queue = createFrameQueue((dragging) => {
      try {
        const frame = render(vertices, size, camera.current, dragging);
        setPicture(frame && recordFrame(frame, size));
      } catch {
        setPicture(null);
      }
    });
    repaint.current = queue.schedule;
    queue.schedule(false);
    return () => {
      repaint.current = null;
      queue.dispose();
    };
  }, [active, camera, repaint, size, vertices]);

  return (
    <>
      <View
        style={styles.container}
        onLayout={onLayout}
        accessible
        accessibilityRole="image"
        accessibilityLabel={t("panels.file.filePanels.builtin.mesh")}
      >
        <SkiaPictureView
          style={styles.container}
          picture={picture ?? undefined}
          pointerEvents="none"
        />
      </View>
      <Text style={styles.notice} numberOfLines={1} accessibilityLiveRegion="polite">
        {picture === null ? t("panels.file.failedToLoadPreview") : t("panels.file.mesh.rotate")}
      </Text>
    </>
  );
}

export function Viewport({ vertices, active, children }: ViewportProps) {
  const { t } = useTranslation();
  const camera = useRef({ ...initialCamera });
  const repaint = useRef<((dragging: boolean) => void) | null>(null);
  const adjust = useStableEvent((dx: number, dy: number, scale: number, dragging: boolean) => {
    if (!repaint.current) return;
    moveCamera(camera.current, dx, dy, scale);
    repaint.current(dragging);
  });
  const reset = useStableEvent(() => {
    Object.assign(camera.current, initialCamera);
    repaint.current?.(false);
  });
  const zoomIn = useStableEvent(() => adjust(0, 0, 1.25, false));
  const zoomOut = useStableEvent(() => adjust(0, 0, 0.8, false));
  const settle = useStableEvent(() => repaint.current?.(false));
  const panels = useMobilePanelGestureRefs();
  const close = useFileExplorerCloseGestureRef();
  const gesture = useMemo(() => {
    const blocked = close ? [...panels, close] : panels;
    const pan = Gesture.Pan()
      .runOnJS(true)
      .blocksExternalGesture(...blocked)
      .maxPointers(1)
      .onChange(({ numberOfPointers, changeX, changeY }) => {
        if (numberOfPointers === 1) adjust(changeX, changeY, 1, true);
      })
      .onEnd(settle);
    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .blocksExternalGesture(...blocked)
      .onChange(({ scaleChange }) => adjust(0, 0, scaleChange, true))
      .onEnd(settle);
    return Gesture.Simultaneous(pan, pinch);
  }, [adjust, close, panels, settle]);

  return (
    <View style={styles.container}>
      <GestureDetector gesture={gesture}>
        <View collapsable={false} style={styles.container}>
          <Surface active={active} vertices={vertices} camera={camera} repaint={repaint} />
        </View>
      </GestureDetector>
      <View style={styles.controls}>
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
        <Button
          size="sm"
          variant="outline"
          leftIcon={Reset}
          accessibilityLabel={t("panels.file.mesh.reset")}
          onPress={reset}
        />
        {children}
      </View>
    </View>
  );
}
