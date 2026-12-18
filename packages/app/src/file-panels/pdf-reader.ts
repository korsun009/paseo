import { mediaType } from "./media-type";

// Keep in sync with both native renderers. Only the current page is rasterized.
export const MAX_PDF_BYTES = 8 * 1024 * 1024;
const MAX_PAGES = 500;
let nextSourceId = 0;

export function pdfSource(extension: string, mime: string, bytes: Uint8Array) {
  if (bytes.byteLength > MAX_PDF_BYTES || mediaType(extension, bytes, mime) !== "application/pdf") {
    throw new Error("Invalid PDF preview");
  }
  // Even a same-path rewrite needs a fresh native view and page state.
  return { id: ++nextSourceId, bytes };
}

interface PdfState {
  frame?: Size;
  page: number;
  count: number;
  zoom: number;
  status: "loading" | "ready" | "failed";
}

export const initialPdfState: PdfState = { page: 0, count: 0, zoom: 1, status: "loading" };

type Action =
  | { type: "render"; page: number; count: number; frame?: Size }
  | { type: "previous" | "next" | "zoomIn" | "zoomOut" };

export function pdfReader(state: PdfState, action: Action): PdfState {
  if (action.type === "render") {
    const { page, count, frame } = action;
    if (page !== state.page || state.status === "failed") return state;
    if (
      !Number.isInteger(count) ||
      count <= page ||
      count > MAX_PAGES ||
      !frame ||
      ![frame.width, frame.height].every((n) => Number.isInteger(n) && n > 0 && n <= 2048)
    ) {
      return { ...state, status: "failed" };
    }
    return { ...state, count, frame, status: "ready" };
  }
  if (state.status !== "ready") return state;
  if (action.type === "zoomIn") return { ...state, zoom: Math.min(3, state.zoom + 0.5) };
  if (action.type === "zoomOut") return { ...state, zoom: Math.max(1, state.zoom - 0.5) };
  const page = state.page + (action.type === "next" ? 1 : -1);
  if (page < 0 || page >= state.count) return state;
  return { ...state, page, zoom: 1, status: "loading" };
}

interface Size {
  width: number;
  height: number;
}

export function pdfCanvas(size: Size, frame: Size | undefined, zoom: number): Size {
  if (!frame || zoom === 1) return size;
  const scale = Math.min(size.width / frame.width, size.height / frame.height) * zoom;
  return {
    width: Math.max(size.width, Math.round(frame.width * scale)),
    height: Math.max(size.height, Math.round(frame.height * scale)),
  };
}

export function pdfViewport(current: Size, { width, height }: Size): Size {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return current;
  }
  return width === current.width && height === current.height ? current : { width, height };
}
