export interface Camera {
  yaw: number;
  pitch: number;
  zoom: number;
}

export const initialCamera: Camera = { yaw: -0.55, pitch: 0.42, zoom: 1 };

interface Viewport {
  width: number;
  height: number;
  camera: Camera;
  vertices: Float32Array;
}

const MAX_EDGE = 900;
const PIXEL_BUDGET = 4_000_000;

function project({ width, height, camera, vertices }: Viewport, points: Float32Array) {
  const scale = 0.92 * Math.min(width, height) * camera.zoom;
  const c = Math.cos(camera.yaw);
  const s = Math.sin(camera.yaw);
  const cp = Math.cos(camera.pitch);
  const sp = Math.sin(camera.pitch);
  for (let i = 0; i < vertices.length; i += 3) {
    const x = vertices[i];
    const y = vertices[i + 1];
    const z = vertices[i + 2];
    const rotated = c * z - s * x;
    points[i] = width / 2 + scale * (c * x + s * z);
    points[i + 1] = height / 2 - scale * (cp * y - sp * rotated);
    points[i + 2] = scale * (sp * y + cp * rotated);
  }
}

export interface Frame {
  width: number;
  height: number;
  depth: Float32Array;
  pixels: Uint8ClampedArray<ArrayBuffer>;
}

interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function bounds(view: { width: number; height: number }, p: Float32Array, i: number): Bounds {
  return {
    left: Math.max(0, Math.ceil(Math.min(p[i], p[i + 3], p[i + 6]))),
    right: Math.min(view.width - 1, Math.floor(Math.max(p[i], p[i + 3], p[i + 6]))),
    top: Math.max(0, Math.ceil(Math.min(p[i + 1], p[i + 4], p[i + 7]))),
    bottom: Math.min(view.height - 1, Math.floor(Math.max(p[i + 1], p[i + 4], p[i + 7]))),
  };
}

// Count the exact loop bounds before allocating or touching the pixel buffers.
function fits(view: Viewport, points: Float32Array, remaining: number) {
  for (let i = 0; i < points.length; i += 9) {
    const { left, right, top, bottom } = bounds(view, points, i);
    if (left > right || top > bottom) continue;
    remaining -= (right - left + 1) * (bottom - top + 1);
    if (remaining < 0) return false;
  }
  return true;
}

function face(frame: Frame, p: Float32Array, i: number) {
  const { left, right, top, bottom } = bounds(frame, p, i);
  if (left > right || top > bottom) return;
  const x = p[i];
  const y = p[i + 1];
  const z = p[i + 2];
  const ax = p[i + 3] - x;
  const ay = p[i + 4] - y;
  const az = p[i + 5] - z;
  const bx = p[i + 6] - x;
  const by = p[i + 7] - y;
  const bz = p[i + 8] - z;
  const nx = ay * bz - az * by;
  const ny = az * bx - ax * bz;
  const nz = ax * by - ay * bx;
  if (Math.abs(nz) < 1e-8) return;

  // Shade both windings. STL normals may be missing or inconsistent.
  const light = (Math.sign(nz) * (-0.4 * nx - 0.6 * ny + 0.69 * nz)) / Math.hypot(nx, ny, nz);
  const shade = 0.3 + 0.7 * Math.max(0, light);
  const { pixels, depth } = frame;
  for (let row = top; row <= bottom; row++) {
    for (let col = left; col <= right; col++) {
      const u = ((col - x) * by - (row - y) * bx) / nz;
      const v = ((row - y) * ax - (col - x) * ay) / nz;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const at = row * frame.width + col;
      const distance = z + u * az + v * bz;
      if (distance <= depth[at]) continue;
      depth[at] = distance;
      pixels[at * 4] = 125 * shade;
      pixels[at * 4 + 1] = 198 * shade;
      pixels[at * 4 + 2] = 244 * shade;
      pixels[at * 4 + 3] = 255;
    }
  }
}

// Reuse the depth and color buffers while dragging. On excessive overdraw
// retry once at lower resolution, then stop even for fully overlapping faces.
export function createRaster(pixelBudget = PIXEL_BUDGET) {
  let frame: Frame | undefined;
  let points = new Float32Array(0);
  return function render(view: Viewport) {
    if (points.length !== view.vertices.length) points = new Float32Array(view.vertices.length);
    const fit = Math.min(1, MAX_EDGE / Math.max(view.width, view.height));
    for (const factor of [fit, fit / 3]) {
      const width = Math.max(1, Math.round(view.width * factor));
      const height = Math.max(1, Math.round(view.height * factor));
      const viewport = { ...view, width, height };
      project(viewport, points);
      if (!fits(viewport, points, pixelBudget)) continue;
      if (!frame || frame.width !== width || frame.height !== height) {
        frame = {
          width,
          height,
          depth: new Float32Array(width * height),
          pixels: new Uint8ClampedArray(width * height * 4),
        };
      }
      frame.depth.fill(-Infinity);
      frame.pixels.fill(0);
      for (let i = 0; i < points.length; i += 9) face(frame, points, i);
      return frame;
    }
    return null;
  };
}
