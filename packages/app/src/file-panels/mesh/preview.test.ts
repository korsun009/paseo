import assert from "node:assert/strict";
import { it } from "vitest";
import { decodeMesh, MAX_MESH_BYTES, MAX_TRIANGLES } from "./decode";
import { createFrameQueue, createMobileRaster, moveCamera } from "./mobile-view";
import { createRaster, initialCamera } from "./raster";

const triangle = [0, 0, 0, 1, 0, 0, 0, 1, 0];

function binaryStl() {
  const bytes = Buffer.alloc(134);
  bytes.write("solid misleading binary header");
  bytes.writeUInt32LE(1, 80);
  triangle.forEach((value, index) => bytes.writeFloatLE(value, 96 + index * 4));
  return bytes;
}

const ascii = `solid test
facet normal 0 0 1
  outer loop
    vertex 0 0 0
    vertex 1e+0 0 0
    vertex 0 1.0 0
  endloop
endfacet
endsolid test`;

it("fits ASCII and binary STL identically, even with a solid binary header", () => {
  const mesh = decodeMesh(binaryStl(), "stl");
  assert.equal(mesh.length, 9);
  assert.deepEqual(decodeMesh(Buffer.from(ascii), "stl"), mesh);
  assert.ok(mesh[0] < 0 && mesh[3] > 0 && mesh[7] > 0);
});

it("rejects malformed, oversized and non-finite STL", () => {
  const bytes = binaryStl();
  assert.throws(() => decodeMesh(bytes.subarray(0, 133), "stl"));
  bytes.writeFloatLE(Infinity, 96);
  assert.throws(() => decodeMesh(bytes, "stl"));
  bytes.writeUInt32LE(0xffffffff, 80);
  assert.throws(() => decodeMesh(bytes, "stl"));
  assert.throws(() => decodeMesh(Buffer.alloc(MAX_MESH_BYTES + 1), "stl"));
  const excessive = Buffer.alloc(84 + 50 * (MAX_TRIANGLES + 1));
  excessive.writeUInt32LE(MAX_TRIANGLES + 1, 80);
  assert.throws(() => decodeMesh(excessive, "stl"));
  for (const token of ["NaN", "1e90", "0x1", ""]) {
    assert.throws(() => decodeMesh(Buffer.from(ascii.replace("1e+0", token)), "stl"));
  }
  assert.throws(() => decodeMesh(Buffer.from(ascii.replace("endfacet", "")), "stl"));
});

const data = Buffer.alloc(40);
triangle.forEach((value, i) => data.writeFloatLE(value, 4 * i));
data.set([0, 1, 2], 36);

function model() {
  return {
    asset: { version: "2.0" },
    buffers: [{ byteLength: 39 }],
    bufferViews: [
      { buffer: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 3 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3" },
      { bufferView: 1, componentType: 5121, count: 3, type: "SCALAR" },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  };
}

function glb(payload = data) {
  const json = JSON.stringify(model());
  const padded = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const size = 28 + padded.length + payload.length;
  const header = [0x46546c67, 2, size, padded.length, 0x4e4f534a];
  const bin = [payload.length, 0x004e4942];
  return Buffer.concat([
    Buffer.from(new Uint32Array(header).buffer),
    padded,
    Buffer.from(new Uint32Array(bin).buffer),
    payload,
  ]);
}

function gltf(
  source = model(),
  uri = "data:application/octet-stream;base64," + data.subarray(0, 39).toString("base64"),
) {
  return Buffer.from(JSON.stringify({ ...source, buffers: [{ byteLength: 39, uri }] }));
}

it("reads indexed GLB and embedded glTF from byte slices, plus non-indexed triangles", () => {
  const expected = decodeMesh(binaryStl(), "stl");
  assert.deepEqual(decodeMesh(glb(), "glb"), expected);
  assert.deepEqual(decodeMesh(gltf(), "gltf"), expected);
  const plain = Buffer.from(gltf().toString().replace(',"indices":1', ""));
  assert.deepEqual(decodeMesh(plain, "gltf"), expected);
});

it("decodes embedded glTF without browser base64 globals and validates padding", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "atob");
  try {
    Reflect.deleteProperty(globalThis, "atob");
    assert.deepEqual(decodeMesh(gltf(), "gltf"), decodeMesh(glb(), "glb"));
    const invalid = data.subarray(0, 39).toString("base64").slice(0, -1) + "=";
    assert.throws(() =>
      decodeMesh(gltf(model(), "data:application/gltf-buffer;base64," + invalid), "gltf"),
    );
  } finally {
    if (original) Object.defineProperty(globalThis, "atob", original);
  }
});

it("refuses external buffers, invalid chunks, out-of-range indices and accessor overflows", () => {
  for (const uri of [
    "file:///tmp/x",
    "https://example.invalid",
    "javascript:void(0)",
    "../x.bin",
    "data:text/html;base64,AAAA",
  ]) {
    assert.throws(() => decodeMesh(gltf(model(), uri), "gltf"));
  }
  const bad = Buffer.from(data);
  bad[36] = 3;
  assert.throws(() => decodeMesh(glb(bad), "glb"));
  assert.throws(() => decodeMesh(glb().subarray(0, -4), "glb"));
  const doc = model();
  doc.accessors[1].count = Number.MAX_SAFE_INTEGER;
  assert.throws(() => decodeMesh(gltf(doc), "gltf"));
  doc.accessors[1].count = 3;
  doc.bufferViews[0].byteLength = 35;
  assert.throws(() => decodeMesh(gltf(doc), "gltf"));
});

it("renders a bounded frame, rotates and resets without changing the source", () => {
  const vertices = decodeMesh(binaryStl(), "stl");
  const render = createRaster();
  const view = { width: 2000, height: 1000, camera: initialCamera, vertices };
  const first = render(view);
  assert.ok(first);
  assert.equal(first.width, 900);
  assert.equal(first.height, 450);
  const original = first.pixels.slice();
  assert.ok(original.includes(255));
  const tilted = render({ ...view, camera: { ...initialCamera, pitch: 1.1, zoom: 2 } });
  assert.ok(tilted);
  assert.notDeepEqual(tilted.pixels, original);
  assert.deepEqual(render(view)?.pixels, original);
  assert.deepEqual(vertices, decodeMesh(binaryStl(), "stl"));
});

it("resolves overlapping surfaces by depth and stops excessive overdraw", () => {
  const render = createRaster();
  const camera = { yaw: 0, pitch: 0, zoom: 1 };
  const near = [-0.3, -0.3, 0.2, 0.3, -0.3, 0.2, 0, 0.3, 0.2];
  const far = [-0.3, -0.3, -0.3, 0.3, -0.3, -0.3, 0, 0.3, 0];
  const view = { width: 128, height: 128, camera };
  const frame = render({ ...view, vertices: Float32Array.from([...near, ...far]) });
  assert.ok(frame);
  assert.ok(frame.depth[64 * 128 + 64] > 0);
  const vertices = new Float32Array(9 * MAX_TRIANGLES);
  for (let i = 0; i < vertices.length; i += 9) vertices.set(near, i);
  assert.equal(render({ ...view, vertices }), null);
});

it("renders mobile STL, glTF and GLB as bounded RGBA frames with a cheaper drag preview", () => {
  const render = createMobileRaster();
  const size = { width: 1200, height: 2400 };
  const camera = { ...initialCamera };
  const vertices = decodeMesh(binaryStl(), "stl");
  const first = render(vertices, size, camera, false);
  assert.ok(first);
  assert.equal(first.width, 320);
  assert.equal(first.height, 640);
  assert.equal(first.pixels.byteLength, first.width * first.height * 4);
  const original = first.pixels.slice();
  assert.ok(original.includes(255));
  assert.deepEqual(render(decodeMesh(gltf(), "gltf"), size, camera, false)?.pixels, original);
  moveCamera(camera, 45, -10, 1.5);
  const drag = render(vertices, size, camera, true);
  assert.ok(drag);
  assert.equal(drag.width, 128);
  assert.equal(drag.height, 256);
  assert.notDeepEqual(render(vertices, size, camera, false)?.pixels, original);
  Object.assign(camera, initialCamera);
  assert.deepEqual(render(decodeMesh(glb(), "glb"), size, camera, false)?.pixels, original);
});

it("keeps pinch and button zoom in range and ignores invalid gesture deltas", () => {
  const camera = { ...initialCamera };
  moveCamera(camera, 20, -40, 100);
  assert.equal(camera.yaw, initialCamera.yaw + 0.2);
  assert.equal(camera.pitch, initialCamera.pitch - 0.4);
  assert.equal(camera.zoom, 8);
  moveCamera(camera, 0, 0, 0.01);
  assert.equal(camera.zoom, 0.25);
  const before = { ...camera };
  moveCamera(camera, NaN, 0, 1);
  moveCamera(camera, 0, Infinity, 1);
  moveCamera(camera, 0, 0, Infinity);
  moveCamera(camera, 0, 0, 0);
  assert.deepEqual(camera, before);
});

it("reuses mobile pixel buffers, reduces overdraw, then recovers on a lighter revision", () => {
  const render = createMobileRaster();
  const size = { width: 640, height: 640 };
  const camera = { yaw: 0, pitch: 0, zoom: 1 };
  const vertices = new Float32Array(9 * 100);
  for (let i = 0; i < vertices.length; i += 9) {
    vertices.set([-0.3, -0.3, 0, 0.3, -0.3, 0, 0, 0.3, 0], i);
  }
  const single = vertices.subarray(0, 9);
  const first = render(single, size, camera, false);
  assert.ok(first);
  assert.equal(first.pixels.byteLength + first.depth.byteLength, 640 * 640 * 8);
  assert.equal(render(single, size, camera, false)?.pixels, first.pixels);
  const reduced = render(vertices.subarray(0, 9 * 15), size, camera, false);
  assert.ok(reduced && reduced.width < first.width);
  assert.equal(render(vertices, size, camera, false), null);
  assert.deepEqual(render(single, size, camera, false)?.pixels, first.pixels);
});

it("coalesces drag updates, settles at full resolution and cancels hidden redraws", () => {
  const callbacks: (() => void)[] = [];
  const cancelled: number[] = [];
  const draws: boolean[] = [];
  const queue = createFrameQueue((moving) => draws.push(moving), {
    requestAnimationFrame: (draw) => callbacks.push(draw) - 1,
    cancelAnimationFrame: (id) => cancelled.push(id),
  });
  queue.schedule(true);
  queue.schedule(true);
  assert.equal(callbacks.length, 1);
  callbacks[0]();
  queue.schedule(true);
  queue.schedule(false);
  callbacks[1]();
  assert.deepEqual(draws, [true, false]);
  queue.schedule(true);
  queue.dispose();
  assert.deepEqual(cancelled, [2]);
  callbacks[2]();
  queue.schedule(false);
  assert.equal(callbacks.length, 3);
  assert.deepEqual(draws, [true, false]);
});
