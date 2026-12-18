import { Buffer } from "buffer";
import { mediaType } from "./media-type";

// Keep the base64 document below 12 MiB before the WebView makes its own copy.
export const MAX_NATIVE_MEDIA_BYTES = 8 * 1024 * 1024;

const css =
  "html,body{height:100%;margin:0}body{display:flex;align-items:center}audio,video{width:100%;min-width:0}video{height:100%;object-fit:contain;background:black}";
const policy = [
  "default-src 'none'",
  "script-src 'none'",
  "connect-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "media-src data:",
  "style-src 'sha256-piFi69jk6PvLKc86n3dmtUXwPzyXbHmIrR5ZFRT6gmY='",
].join("; ");

function hasMp3Frame(bytes: Uint8Array) {
  let offset = 0;
  // An ID3v2 tag alone is not audio. Its size uses seven bits per byte.
  if (bytes[0] === 0x49) {
    if (bytes[3] < 2 || bytes[3] > 4) return false;
    for (const byte of bytes.subarray(6, 10)) {
      if (byte > 127) return false;
      offset = offset * 128 + byte;
    }
    offset += 10;
    if (bytes[3] === 4 && bytes[5] & 0x10) offset += 10;
  }
  if (offset + 4 > bytes.length) return false;
  const header = bytes[offset + 1];
  const rates = bytes[offset + 2];
  return (
    bytes[offset] === 0xff &&
    (header & 0xe6) === 0xe2 && // sync and Layer III
    (header & 0x18) !== 0x08 && // reserved MPEG version
    (rates & 0xf0) !== 0xf0 &&
    (rates & 0x0c) !== 0x0c
  );
}

function hasMp4Brand(bytes: Uint8Array) {
  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (boxSize < 16 || boxSize + 8 > bytes.length || boxSize % 4 !== 0) return false;
  // Images can also have an ftyp box. Inspect the major and compatible brands
  // (skip the minor version), bounding the scan even for a forged box length.
  for (let offset = 8; offset < Math.min(boxSize, 256); offset += 4) {
    if (offset === 12) continue;
    const brand = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    if (/^(?:isom|iso[2-9]|mp4[12]|M4[ABPV] |avc1|dash|MSNV|cmf[acsv])$/.test(brand)) return true;
  }
  return false;
}

function hasMediaHeader(type: string, bytes: Uint8Array) {
  switch (type) {
    case "audio/mpeg":
      return hasMp3Frame(bytes);
    case "audio/mp4":
    case "video/mp4":
      return hasMp4Brand(bytes);
    case "audio/ogg":
    case "video/ogg":
      return bytes.length >= 27 && bytes[4] === 0;
    case "audio/wav":
      return bytes.length >= 36;
    case "audio/flac":
      return bytes.length >= 42;
    case "video/webm":
      return String.fromCharCode(...bytes.subarray(0, 256)).includes("webm");
    default:
      return false;
  }
}

export function nativeMediaSource(extension: string, bytes: Uint8Array) {
  if (bytes.length < 12 || bytes.length > MAX_NATIVE_MEDIA_BYTES) {
    throw new Error("Invalid media size");
  }
  // Only a signature-derived type and base64 enter markup. Never interpolate a
  // host-provided MIME type, name, path or URL.
  const type = mediaType(extension, bytes, "");
  if (!type || !hasMediaHeader(type, bytes)) throw new Error("Invalid media header");
  const tag = type.startsWith("audio/") ? "audio" : "video";
  const encoded = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
  const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>${css}</style>
<${tag} controls preload="metadata" playsinline controlslist="nodownload noremoteplayback" disableremoteplayback disablepictureinpicture src="data:${type};base64,${encoded}"></${tag}>`;
  return { html, baseUrl: "about:blank" };
}
