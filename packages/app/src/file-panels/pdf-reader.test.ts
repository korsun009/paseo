import assert from "node:assert/strict";
import { it } from "vitest";
import {
  initialPdfState,
  pdfReader,
  pdfSource,
  pdfViewport,
  pdfCanvas,
  MAX_PDF_BYTES,
} from "./pdf-reader";

const frame = { width: 1200, height: 1600 };

it("requires a bounded PDF with consistent extension, MIME and signature", () => {
  const bytes = Buffer.from("%PDF-1.7\n");
  assert.equal(pdfSource("pdf", "application/pdf", bytes).bytes, bytes);
  assert.throws(() => pdfSource("pdf", "text/html", bytes));
  assert.throws(() => pdfSource("html", "application/pdf", bytes));
  assert.throws(() => pdfSource("pdf", "application/pdf", Buffer.from("<html>%PDF-1.7")));
  assert.throws(() => pdfSource("pdf", "application/pdf", Buffer.from("%PDF-")));
  const large = Buffer.alloc(MAX_PDF_BYTES + 1);
  large.set(bytes);
  assert.throws(() => pdfSource("pdf", "application/pdf", large));
  const exact = large.subarray(0, MAX_PDF_BYTES);
  const a = pdfSource("pdf", "application/pdf", exact);
  const b = pdfSource("pdf", "application/pdf", exact);
  assert.notEqual(a.id, b.id);
});

it("serializes page changes, ignores stale results and bounds navigation and zoom", () => {
  const first = pdfReader(initialPdfState, { type: "render", page: 0, count: 2, frame });
  assert.equal(pdfReader(first, { type: "previous" }), first);
  const next = pdfReader(first, { type: "next" });
  assert.equal(next.page, 1);
  assert.equal(next.status, "loading");
  assert.equal(pdfReader(next, { type: "next" }), next);
  assert.equal(pdfReader(next, { type: "render", page: 0, count: 0 }), next);
  const last = pdfReader(next, { type: "render", page: 1, count: 2, frame });
  assert.equal(last.status, "ready");
  assert.equal(pdfReader(last, { type: "next" }), last);
  let zoomed = last;
  for (let i = 0; i < 10; i++) zoomed = pdfReader(zoomed, { type: "zoomIn" });
  assert.equal(zoomed.zoom, 3);
  assert.equal(pdfReader(zoomed, { type: "previous" }).zoom, 1);
  assert.equal(pdfReader(last, { type: "zoomOut" }).zoom, 1);
});

it("fails closed for corrupt, empty and over-budget render results", () => {
  for (const count of [0, -1, 0.1, 501, NaN, Infinity]) {
    const result = pdfReader(initialPdfState, { type: "render", page: 0, count, frame });
    assert.equal(result.status, "failed");
  }
  assert.equal(
    pdfReader(initialPdfState, { type: "render", page: 0, count: 500, frame }).status,
    "ready",
  );
  for (const width of [0, NaN, 2049]) {
    const result = pdfReader(initialPdfState, {
      type: "render",
      page: 0,
      count: 1,
      frame: { width, height: 1 },
    });
    assert.equal(result.status, "failed");
  }
});

it("zooms the page instead of scaling blank margins off screen", () => {
  const size = { width: 320, height: 640 };
  assert.deepEqual(pdfCanvas(size, frame, 1), size);
  assert.deepEqual(pdfCanvas(size, { width: 1600, height: 400 }, 3), { width: 960, height: 640 });
  assert.deepEqual(pdfCanvas(size, { width: 400, height: 1600 }, 3), { width: 480, height: 1920 });
});

it("keeps a valid viewport while a retained panel is hidden", () => {
  const size = { width: 360, height: 640 };
  assert.equal(pdfViewport(size, { width: 0, height: 640 }), size);
  assert.equal(pdfViewport(size, { width: 360, height: NaN }), size);
  assert.deepEqual(pdfViewport(size, { width: 640, height: 360 }), { width: 640, height: 360 });
});
