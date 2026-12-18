function hasMp3Header(head: string, bytes: Uint8Array): boolean {
  return head.startsWith("ID3") || (bytes[0] === 255 && (bytes[1] & 224) === 224);
}

// Never hand an arbitrary daemon MIME type to an unsandboxed PDF viewer.
export function mediaType(extension: string, bytes: Uint8Array, mime: string): string | null {
  const head = String.fromCharCode(...bytes.subarray(0, 16));
  const supplied = mime.split(";")[0].trim().toLowerCase();
  if (extension === "pdf") {
    return supplied === "application/pdf" && /^%PDF-\d\.\d/.test(head) ? supplied : null;
  }
  if (extension === "mp3" && hasMp3Header(head, bytes)) return "audio/mpeg";
  if (extension === "wav" && head.startsWith("RIFF") && head.startsWith("WAVE", 8))
    return "audio/wav";
  if (extension === "flac" && head.startsWith("fLaC")) return "audio/flac";
  if (head.startsWith("OggS")) {
    if (extension === "ogg" || extension === "oga") return "audio/ogg";
    if (extension === "ogv") return "video/ogg";
  }
  if (head.startsWith("ftyp", 4)) {
    if (extension === "mp4") return "video/mp4";
    if (extension === "m4a") return "audio/mp4";
  }
  if (extension === "webm" && head.startsWith("\x1a\x45\xdf\xa3")) return "video/webm";
  return null;
}
