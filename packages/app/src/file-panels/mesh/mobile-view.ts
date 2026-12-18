import { createRaster, type Camera } from "./raster";

export interface Size {
  width: number;
  height: number;
}

interface FrameClock {
  requestAnimationFrame(draw: () => void): number;
  cancelAnimationFrame(id: number): void;
}

export function createFrameQueue(draw: (moving: boolean) => void, clock: FrameClock = globalThis) {
  let pending: number | undefined;
  let dragging = false;
  let disposed = false;
  function flush() {
    pending = undefined;
    if (!disposed) draw(dragging);
  }
  return {
    schedule(moving: boolean) {
      if (disposed) return;
      dragging = moving;
      if (pending === undefined) pending = clock.requestAnimationFrame(flush);
    },
    dispose() {
      disposed = true;
      if (pending !== undefined) clock.cancelAnimationFrame(pending);
    },
  };
}

export function moveCamera(camera: Camera, dx: number, dy: number, scale: number) {
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(scale) || scale <= 0) return;
  camera.yaw += dx * 0.01;
  camera.pitch += dy * 0.01;
  camera.zoom = Math.max(0.25, Math.min(8, camera.zoom * scale));
}

// Bound both JS pixel work and native image uploads independently of device density.
export function createMobileRaster() {
  const render = createRaster(1_000_000);
  return function draw(vertices: Float32Array, size: Size, camera: Camera, dragging: boolean) {
    const edge = dragging ? 256 : 640;
    const factor = Math.min(2, edge / Math.max(size.width, size.height));
    return render({
      vertices,
      camera,
      width: size.width * factor,
      height: size.height * factor,
    });
  };
}
