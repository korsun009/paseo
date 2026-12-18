export const MAX_MESH_BYTES = 2 * 1024 * 1024;
export const MAX_TRIANGLES = 30_000;

class InvalidMesh extends Error {}

function check(valid: boolean): asserts valid {
  if (!valid) throw new InvalidMesh();
}

export function decodeMesh(bytes: Uint8Array, extension: string): Float32Array {
  check(bytes.length > 0 && bytes.length <= MAX_MESH_BYTES);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (extension === "stl") return center(stl(view));
  check(extension === "glb" || extension === "gltf");
  return center(gltf(extension === "glb" ? unpack(view) : { json: bytes }));
}

// Fit a sphere once so rotating a long part never changes its apparent scale.
function center(vertices: Float32Array) {
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i++) {
    const n = vertices[i];
    check(Number.isFinite(n));
    low[i % 3] = Math.min(low[i % 3], n);
    high[i % 3] = Math.max(high[i % 3], n);
  }
  const origin = low.map((n, i) => (n + high[i]) / 2);
  const diameter = Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]);
  check(diameter > 0 && Number.isFinite(diameter));
  for (let i = 0; i < vertices.length; i++) {
    vertices[i] = (vertices[i] - origin[i % 3]) / diameter;
  }
  return vertices;
}

function stl(view: DataView) {
  const count = view.byteLength >= 84 ? view.getUint32(80, true) : 0;
  if (84 + count * 50 !== view.byteLength || count === 0) return asciiStl(view);
  check(count <= MAX_TRIANGLES);
  const positions = new Float32Array(count * 9);
  for (let face = 0; face < count; face++) {
    const start = 84 + face * 50 + 12;
    for (let i = 0; i < 9; i++) {
      positions[face * 9 + i] = view.getFloat32(start + i * 4, true);
    }
  }
  return positions;
}

function asciiStl(view: DataView) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(view).trim();
  const header = /^solid\b[^\r\n]*[\r\n]/i.exec(text);
  check(header !== null);
  const words = /\S+/g;
  words.lastIndex = header[0].length;
  function next() {
    const word = words.exec(text);
    check(word !== null && word[0].length <= 64);
    return word[0].toLowerCase();
  }
  function coordinate() {
    const token = next();
    check(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/.test(token));
    const value = Number(token);
    check(Number.isFinite(Math.fround(value)));
    return value;
  }
  const positions: number[] = [];
  for (let word = next(); word !== "endsolid"; word = next()) {
    check(word === "facet" && positions.length < MAX_TRIANGLES * 9);
    check(next() === "normal");
    for (let i = 0; i < 3; i++) coordinate();
    check(next() === "outer" && next() === "loop");
    for (let i = 0; i < 3; i++) {
      check(next() === "vertex");
      positions.push(coordinate(), coordinate(), coordinate());
    }
    check(next() === "endloop" && next() === "endfacet");
  }
  check(positions.length > 0 && !/[\r\n]/.test(text.slice(words.lastIndex)));
  return Float32Array.from(positions);
}

interface Container {
  json: Uint8Array;
  bin?: DataView;
}

function unpack(view: DataView): Container {
  check(view.byteLength >= 28 && view.getUint32(0, true) === 0x46546c67);
  check(view.getUint32(4, true) === 2 && view.getUint32(8, true) === view.byteLength);
  const size = view.getUint32(12, true);
  const offset = 20 + size;
  check(size % 4 === 0 && offset + 8 <= view.byteLength && view.getUint32(16, true) === 0x4e4f534a);
  const length = view.getUint32(offset, true);
  check(length % 4 === 0 && offset + 8 + length === view.byteLength);
  check(view.getUint32(offset + 4, true) === 0x004e4942);
  return {
    json: new Uint8Array(view.buffer, view.byteOffset + 20, size),
    bin: new DataView(view.buffer, view.byteOffset + offset + 8, length),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function object(value: unknown) {
  check(isRecord(value));
  return value;
}

function uint(value: unknown) {
  check(typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
  return value;
}

function entry(list: unknown, index: unknown) {
  check(Array.isArray(list));
  return object(list[uint(index)]);
}

function only(list: unknown) {
  check(Array.isArray(list) && list.length === 1);
  return object(list[0]);
}

function documentRoot(json: Uint8Array) {
  // A large base64 string is cheap to parse. A similar number of tiny objects isn't.
  let quoted = false;
  let escaped = false;
  let tokens = 0;
  let depth = 0;
  for (const byte of json) {
    if (quoted) {
      if (byte === 34 && !escaped) quoted = false;
      escaped = byte === 92 && !escaped;
      continue;
    }
    if (byte === 34) quoted = true;
    if (byte === 123 || byte === 91) depth++;
    if (byte === 125 || byte === 93) depth--;
    if (byte === 44 || byte === 123 || byte === 91) tokens++;
    check(tokens <= 16_384 && depth <= 32 && depth >= 0);
  }
  const doc = object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(json)));
  check(object(doc.asset).version === "2.0" && doc.extensionsRequired === undefined);
  return doc;
}

function embedded(uri: unknown, size: number) {
  check(typeof uri === "string");
  const prefix = /^data:(?:application\/octet-stream|application\/gltf-buffer);base64,/i.exec(uri);
  check(prefix !== null && uri.length - prefix[0].length === Math.ceil(size / 3) * 4);
  const encoded = uri.slice(prefix[0].length);
  check(/^[A-Za-z0-9+/]+={0,2}$/.test(encoded));
  const decoded = atob(encoded);
  check(decoded.length === size);
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = decoded.charCodeAt(i);
  return new DataView(bytes.buffer);
}

function bufferData(uri: unknown, size: number, bin?: DataView) {
  if (!bin) return embedded(uri, size);
  check(uri === undefined && size <= bin.byteLength && bin.byteLength - size <= 3);
  return new DataView(bin.buffer, bin.byteOffset, size);
}

function componentWidth(kind: unknown) {
  switch (kind) {
    case 5121:
      return 1;
    case 5123:
      return 2;
    case 5125:
      return 4;
    default:
      throw new InvalidMesh();
  }
}

interface AccessorInput {
  doc: Record<string, unknown>;
  size: number;
  index: unknown;
  type: "VEC3" | "SCALAR";
}

function accessor({ doc, size, index, type }: AccessorInput) {
  const spec = entry(doc.accessors, index);
  check(spec.type === type && !spec.sparse && !spec.normalized);
  const count = uint(spec.count);
  check(count > 0 && count <= MAX_TRIANGLES * 3);
  const view = entry(doc.bufferViews, spec.bufferView);
  const start = uint(view.byteOffset ?? 0);
  const length = uint(view.byteLength);
  check(view.buffer === 0 && !view.extensions && start + length <= size);
  const position = type === "VEC3";
  if (position) check(spec.componentType === 5126);
  const width = position ? 12 : componentWidth(spec.componentType);
  const stride = uint(view.byteStride ?? width);
  check(stride >= width && stride <= 252);
  check(position ? stride % 4 === 0 : stride === width);
  const offset = uint(spec.byteOffset ?? 0);
  check(offset + (count - 1) * stride + width <= length);
  return { start: start + offset, stride, count };
}

function readIndex(buffer: DataView, indices: ReturnType<typeof accessor>, i: number) {
  const at = indices.start + i * indices.stride;
  if (indices.stride === 1) return buffer.getUint8(at);
  if (indices.stride === 2) return buffer.getUint16(at, true);
  return buffer.getUint32(at, true);
}

function gltf({ json, bin }: Container) {
  const doc = documentRoot(json);
  const primitive = only(only(doc.meshes).primitives);
  check((primitive.mode ?? 4) === 4 && !primitive.extensions && !primitive.targets);
  const descriptor = only(doc.buffers);
  const size = uint(descriptor.byteLength);
  check(size > 0 && size <= MAX_MESH_BYTES);
  const index = object(primitive.attributes).POSITION;
  const positions = accessor({ doc, size, index, type: "VEC3" });
  const indices =
    primitive.indices === undefined
      ? null
      : accessor({ doc, size, index: primitive.indices, type: "SCALAR" });
  const count = indices?.count ?? positions.count;
  check(count % 3 === 0);
  const buffer = bufferData(descriptor.uri, size, bin);
  const vertices = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const vertex = indices ? readIndex(buffer, indices, i) : i;
    check(vertex < positions.count);
    const at = positions.start + vertex * positions.stride;
    for (let j = 0; j < 3; j++) vertices[i * 3 + j] = buffer.getFloat32(at + 4 * j, true);
  }
  return vertices;
}
