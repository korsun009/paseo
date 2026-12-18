import type { StreamItem } from "@/types/stream";
import { inlineDocuments } from "./inline";

export interface Artifact {
  path: string;
  sourceId: string;
  image: boolean;
  html?: string;
  inline?: boolean;
}

const IMAGE = /\.(png|jpe?g|webp|gif|apng|bmp|avif)$/i;
const DOCUMENT =
  /\.(html?|svg|pdf|mp4|webm|mov|mp3|wav|ogg|oga|ogv|m4a|flac|csv|tsv|mermaid|mmd|jsonl|ndjson|docx|xlsx|pptx|7z|zip|stl|glb|gltf)$/i;
const IGNORE =
  /^(node_modules|__pycache__|vendor|coverage|\.git|\.cache|\.env.*|latest\.png|Thumbs\.db)$/i;
const GENERATOR = /^(?:imagegen|image_gen|generate_image|image_generation|images_generate)$/i;
const MAX_OUTPUTS = 32;

// Treat provider paths as hints, not permission to load arbitrary files. Existing
// workspace file APIs remain responsible for authorization and symlink checks.
export function relativeArtifactPath(raw: string, root: string): string | null {
  if (!root || !raw || raw.length > 2048 || /[\p{Cc}\p{Cs}%?#<>"|*]/u.test(raw)) return null;
  let path = raw.replaceAll("\\", "/");
  const base = root.replaceAll("\\", "/").replace(/\/+$/, "") + "/";
  if (path.startsWith("//")) return null;
  if (path.startsWith("/") || /^[a-z]:\//i.test(path)) {
    const windows = /^[a-z]:\//i.test(base);
    if (!(windows ? path.toLowerCase().startsWith(base.toLowerCase()) : path.startsWith(base)))
      return null;
    path = path.slice(base.length);
  }
  path = path.replace(/^(?:\.\/)+/, "");
  if (path.includes(":") || path.startsWith("~") || (!IMAGE.test(path) && !DOCUMENT.test(path)))
    return null;
  const piOutput = /^\.pi\/openai-codex-images\/ig_[a-z0-9_-]+\.(png|jpe?g|webp)$/i.test(path);
  if (
    path
      .split("/")
      .some(
        (part) =>
          !part || /[. ]$/.test(part) || IGNORE.test(part) || (part.startsWith(".") && !piOutput),
      )
  )
    return null;
  return path;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function generatedPaths(output: unknown): string[] {
  const paths: string[] = [];
  function readText(text: unknown) {
    if (typeof text !== "string") return;
    for (const line of text.slice(0, 16384).split(/\r?\n/)) {
      const match = /^Generated image:\s*(.+)$/i.exec(line.trim());
      if (match) paths.push(match[1]!.trim());
    }
  }
  if (isRecord(output)) {
    for (const data of [output, output.structuredContent, output.details]) {
      if (!isRecord(data)) continue;
      for (const path of [
        data.path,
        data.filePath,
        data.outputPath,
        ...(Array.isArray(data.paths) ? data.paths.slice(0, MAX_OUTPUTS) : []),
      ]) {
        if (typeof path === "string") paths.push(path);
      }
    }
    readText(output.text);
    readText(output.output);
    if (Array.isArray(output.content)) {
      for (const block of output.content.slice(0, MAX_OUTPUTS)) {
        if (isRecord(block) && block.type === "text") readText(block.text);
      }
    }
  } else readText(output);
  return paths;
}

function alreadyRendered(items: readonly StreamItem[], path: string, callId: string): boolean {
  const escaped = path.split("/").map(encodeURIComponent).join("/");
  return items.some((item) => {
    if (item.kind !== "assistant_message") return false;
    if (item.messageId?.startsWith("tool-image:" + callId + ":")) return true;
    if (!item.text.includes("![")) return false;
    return (
      item.text.includes("](" + path + ")") ||
      item.text.includes("](" + escaped + ")") ||
      item.text.includes("](./" + path + ")") ||
      item.text.includes("](<" + path + ">)")
    );
  });
}

function snapshot(item: StreamItem, path: string) {
  if (item.kind !== "tool_call" || item.payload.source !== "agent" || !/\.html?$/i.test(path))
    return;
  const { detail } = item.payload.data;
  if (
    detail.type === "write" &&
    typeof detail.content === "string" &&
    detail.content.length <= 512 * 1024
  )
    return detail.content;
}

function appendInlineDocuments(items: readonly StreamItem[], files: Artifact[]) {
  if (!files.some((f) => /\.html?$/i.test(f.path))) {
    const reply = items.findLast((item) => item.kind === "assistant_message");
    if (reply?.kind === "assistant_message") {
      for (const [i, html] of inlineDocuments(reply).entries()) {
        files.push({
          path: "HTML " + (i + 1),
          inline: true,
          sourceId: reply.id,
          image: false,
          html,
        });
      }
    }
  }
}

/** Only evidence from this turn, never timestamps, prompts or shell output. */
export function collectArtifacts(items: readonly StreamItem[], root: string): Artifact[] {
  const results = new Map<string, Artifact>();
  for (const item of items) {
    if (item.kind !== "tool_call" || item.payload.source !== "agent") continue;
    const { status, detail, name, callId } = item.payload.data;
    if (status !== "completed") continue;
    const generated = detail.type === "unknown" && GENERATOR.test(name);
    let candidates: string[] = [];
    if (detail.type === "write" || detail.type === "edit") candidates = [detail.filePath];
    else if (generated && detail.type === "unknown") candidates = generatedPaths(detail.output);
    for (const raw of candidates) {
      if (typeof raw !== "string") continue;
      const path = relativeArtifactPath(raw, root);
      if (!path) continue;
      const image = IMAGE.test(path);
      if (generated && !image) continue;
      if (image && alreadyRendered(items, path, callId)) continue;
      const html = snapshot(item, path);
      results.set(path, { sourceId: item.id, path, image, html });
      if (results.size === MAX_OUTPUTS) break;
    }
    if (results.size === MAX_OUTPUTS) break;
  }
  const files = Array.from(results.values());
  appendInlineDocuments(items, files);
  // An HTML write often ships a whole asset directory. Don't mount dozens
  // of unrelated image decoders for that turn.
  return files.some((f) => /\.html?$/i.test(f.path))
    ? files.filter((f) => !f.image || f.path.startsWith(".pi/"))
    : files;
}
