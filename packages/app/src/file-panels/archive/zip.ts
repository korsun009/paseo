import { nativeInflater } from "./inflater";
export const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;

export interface Entry {
  local: number;
  path: string;
  size: number;
  start: number;
  packed: number;
  method: number;
  crc: number;
}

export class ArchiveLimit extends Error {}
export class InvalidArchive extends Error {}

export function readZip(bytes: Uint8Array): Entry[] {
  if (bytes.length > MAX_ARCHIVE_BYTES) throw new ArchiveLimit();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  let end = bytes.length - 22;
  const min = Math.max(0, end - 65535);
  while (end >= min) {
    if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break;
    end--;
  }
  if (end < min || u32(end + 4) !== 0) throw new InvalidArchive();
  const count = u16(end + 10);
  const length = u32(end + 12);
  const directory = u32(end + 16);
  if (count > 4096 || length > 1024 * 1024) throw new ArchiveLimit();
  if (u16(end + 8) !== count || directory + length !== end) throw new InvalidArchive();
  const entries: Entry[] = [];
  const paths = new Set<string>();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let cursor = directory;
  for (let i = 0; i < count; i++) {
    const { entry, next } = readEntry(cursor);
    if (paths.has(entry.path)) throw new InvalidArchive();
    paths.add(entry.path);
    entries.push(entry);
    cursor = next;
  }
  if (cursor !== end) throw new InvalidArchive();
  let boundary = 0;
  for (const entry of [...entries].sort((a, b) => a.local - b.local)) {
    if (entry.local < boundary) throw new InvalidArchive();
    boundary = entry.start + entry.packed;
  }
  return entries;

  function validateLocal(entry: Entry, flags: number, nameLength: number) {
    const { start, local, packed, method, crc, size } = entry;
    if (
      start + packed > directory ||
      u16(local + 26) !== nameLength ||
      u16(local + 6) !== flags ||
      u16(local + 8) !== method
    )
      throw new InvalidArchive();
    // Streaming writers append a data descriptor instead of filling the local sizes.
    if (flags & 8) return;
    if (u32(local + 14) !== crc || u32(local + 18) !== packed || u32(local + 22) !== size) {
      throw new InvalidArchive();
    }
  }

  function readEntry(offset: number) {
    if (offset + 46 > end || u32(offset) !== 0x02014b50) throw new InvalidArchive();
    const flags = u16(offset + 8);
    const method = u16(offset + 10);
    const crc = u32(offset + 16);
    const packed = u32(offset + 20);
    const size = u32(offset + 24);
    const nameLength = u16(offset + 28);
    const local = u32(offset + 42);
    const name = offset + 46;
    if (nameLength > 512) throw new ArchiveLimit();
    if (flags & 0x2041 || u16(offset + 34) || size === 0xffffffff) throw new InvalidArchive();
    const next = name + nameLength + u16(offset + 30) + u16(offset + 32);
    if (next > end || local + 30 > directory || u32(local) !== 0x04034b50)
      throw new InvalidArchive();
    const start = local + 30 + nameLength + u16(local + 28);
    const raw = bytes.subarray(name, name + nameLength);
    if (!raw.every((byte, j) => bytes[local + 30 + j] === byte)) throw new InvalidArchive();
    const path = safePath(decoder.decode(raw));
    if (method === 0 && packed !== size) throw new InvalidArchive();
    const entry = { path, start, packed, size, method, crc, local };
    validateLocal(entry, flags, nameLength);
    return { entry, next };
  }
}

function safePath(path: string) {
  const segments = path.replace(/\/$/, "").split("/");
  if (segments.length > 32) throw new ArchiveLimit();
  const unsafe = segments.some((part) => !part || part === "." || part === "..");
  if (unsafe || /[\\:\u202a-\u202e\u2066-\u2069]|\p{Cc}/u.test(path)) throw new InvalidArchive();
  return path;
}

function checksum(bytes: Uint8Array) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

// Feed small chunks so a lying size field cannot queue a whole expanded member at once.
async function inflate(bytes: Uint8Array, size: number, signal: AbortSignal) {
  const output = new Uint8Array(size);
  let source = 0;
  let written = 0;
  const chunks = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (source >= bytes.length) return controller.close();
      controller.enqueue(new Uint8Array(bytes.subarray(source, source + 2048)));
      source += 2048;
    },
  });
  const reader = chunks.pipeThrough(new DecompressionStream("deflate-raw"), { signal }).getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (written + value.length > size) throw new ArchiveLimit();
      output.set(value, written);
      written += value.length;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (written !== size) throw new InvalidArchive();
  return output;
}

export function officeReader(
  bytes: Uint8Array,
  entries: Entry[],
  signal: AbortSignal,
  decode: typeof inflate = nativeInflater ?? inflate,
) {
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  let remaining = 6 * 1024 * 1024;
  return async (path: string) => {
    if (signal.aborted) throw new InvalidArchive();
    const entry = byPath.get(path);
    if (!entry || (entry.method !== 0 && entry.method !== 8)) throw new InvalidArchive();
    const { size, packed, start, method, crc } = entry;
    remaining -= Math.max(size, packed);
    if (remaining < 0 || size > 2 * 1024 * 1024 || size > packed * 200) throw new ArchiveLimit();
    const data = bytes.subarray(start, start + packed);
    const raw = method === 0 ? data : await decode(data, size, signal);
    if (signal.aborted) throw new InvalidArchive();
    if (raw.length !== size || checksum(raw) !== crc) throw new InvalidArchive();
    return new TextDecoder("utf-8", { fatal: true }).decode(raw);
  };
}
