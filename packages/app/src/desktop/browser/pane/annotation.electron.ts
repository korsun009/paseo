import type { BrowserElementSelection } from "./element-selector.electron";

type Rect = BrowserElementSelection["boundingRect"];
export interface AnnotationViewport {
  width: number;
  height: number;
  masks: Rect[];
}

export function annotationCaptureMode(annotations: boolean, screenshots: boolean) {
  if (!screenshots) return "none";
  return annotations ? "viewport" : "element";
}

const voidTags = new Set(["input", "img", "br", "hr", "embed", "source", "area", "wbr"]);
const opaqueTags = new Set(["textarea", "select", "iframe", "object", "canvas", "video", "audio"]);
const excludedTags = new Set([
  "script",
  "style",
  "template",
  "noscript",
  "meta",
  "link",
  "base",
  "title",
  "option",
]);

function cleanText(text: string) {
  return text
    .replace(/\s+/g, " ")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, "[URL]")
    .replace(/\b(?:bearer|password|token|secret|api[_-]?key)\s*[:=]?\s*\S+/gi, "[…]")
    .replace(/[a-zA-Z0-9_+/-]{24,}={0,2}/g, "[…]");
}

// Reconstruct a small fragment from visible nodes. Never interpolate guest attributes
// or raw markup, even if a page replaces the picker result.
export function safeAnnotationSelection(
  selection: BrowserElementSelection,
): BrowserElementSelection {
  let remaining = 64;
  let chars = 500;
  const text: string[] = [];
  function html(node: unknown, depth: number): string {
    if (depth > 8 || remaining-- <= 0 || !chars) return "…";
    if (typeof node === "string") {
      const value = cleanText(node).slice(0, chars);
      chars -= value.length;
      text.push(value);
      return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    }
    if (!Array.isArray(node)) return "";
    const tag = node[0];
    if (typeof tag !== "string" || !/^[a-z][a-z0-9-]{0,40}$/.test(tag) || excludedTags.has(tag))
      return "";
    if (voidTags.has(tag)) return "<" + tag + ">";
    let content = "";
    if (!opaqueTags.has(tag)) {
      for (const child of node.slice(1, 65)) {
        content += html(child, depth + 1);
        if (remaining <= 0 || !chars) break;
      }
    }
    return "<" + tag + ">" + content + "</" + tag + ">";
  }
  const tag = /^[a-z][a-z0-9-]{0,40}$/.test(selection.tag) ? selection.tag : "element";
  const fragment =
    Array.isArray(selection.visibleContent) && selection.visibleContent[0] === tag
      ? html(selection.visibleContent, 0)
      : "";
  const url = URL.canParse(selection.url) ? new URL(selection.url) : null;
  const { x, y, width, height } = selection.boundingRect;
  return {
    url: url && ["http:", "https:"].includes(url.protocol) ? url.origin : "about:blank",
    selector: tag,
    tag,
    text: text.join(" ").trim().slice(0, 500),
    outerHTML: fragment || "[HTML unavailable]",
    computedStyles: {},
    reactSource: null,
    parentChain: [],
    children: [],
    boundingRect: { x, y, width, height },
    viewport: selection.viewport,
    anchor: selection.anchor,
  };
}

function viewportCaptureRect(viewport: AnnotationViewport | undefined): Rect | null {
  if (
    !viewport ||
    !Number.isSafeInteger(viewport.width) ||
    !Number.isSafeInteger(viewport.height) ||
    !Array.isArray(viewport.masks) ||
    viewport.masks.length > 200 ||
    viewport.masks.some(
      (mask) =>
        ![mask?.x, mask?.y, mask?.width, mask?.height].every(Number.isFinite) ||
        mask.width <= 0 ||
        mask.height <= 0,
    )
  ) {
    return null;
  }
  return { x: 0, y: 0, width: viewport.width, height: viewport.height };
}

export async function captureAnnotation(input: {
  mode: ReturnType<typeof annotationCaptureMode>;
  selection: BrowserElementSelection;
  isCurrent: () => boolean;
  verify: () => Promise<boolean>;
  capture: (rect: Rect) => Promise<string | null>;
}): Promise<string | null> {
  const { mode, selection, isCurrent, verify, capture } = input;
  if (mode === "none" || !isCurrent()) return null;
  const viewport = selection.viewport;
  const rect = mode === "element" ? selection.boundingRect : viewportCaptureRect(viewport);
  if (!rect || !(rect.width > 0 && rect.height > 0) || rect.width * rect.height > 32_000_000)
    return null;
  if (!(await verify()) || !isCurrent()) return null;
  const data = await capture(rect);
  if (!data || !isCurrent() || !(await verify()) || !isCurrent()) return null;
  if (mode === "element") return data;
  if (!viewport) return null;
  return markViewport(data, viewport, selection.boundingRect, isCurrent);
}

async function markViewport(
  data: string,
  viewport: AnnotationViewport,
  target: Rect,
  isCurrent: () => boolean,
): Promise<string | null> {
  const image = new Image();
  image.src = data;
  await image.decode();
  if (!isCurrent()) return null;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d");
  if (!context || canvas.width * canvas.height > 32_000_000) return null;
  const sx = canvas.width / viewport.width;
  const sy = canvas.height / viewport.height;
  if (Math.abs(sx - sy) > 0.02) return null;
  context.drawImage(image, 0, 0);
  context.scale(sx, sy);
  context.fillStyle = "#27272a";
  for (const mask of viewport.masks) {
    context.fillRect(mask.x - 2, mask.y - 2, mask.width + 4, mask.height + 4);
  }
  const { x, y, width, height } = target;
  context.strokeStyle = "#ffffff";
  context.lineWidth = 4;
  context.strokeRect(x - 2, y - 2, width + 4, height + 4);
  context.strokeStyle = "#2563eb";
  context.lineWidth = 2;
  context.strokeRect(x - 2, y - 2, width + 4, height + 4);
  return canvas.toDataURL("image/png");
}
