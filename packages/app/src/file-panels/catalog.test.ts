import { describe, expect, it } from "vitest";
import { filePanelCatalog, isPanelEnabled } from "./catalog";
import { mediaType } from "./media-type";
import { previewRows } from "./data-rows";
import { resolveFilePanel, type FilePanelCandidate, type FilePanelFile } from "./resolve";

const builtins = filePanelCatalog([]);

const richMarkdown: FilePanelCandidate = {
  id: "plugin:notes/rich",
  builtin: false,
  files: { extensions: ["md"] },
};

function textFile(path: string): FilePanelFile {
  return { path, kind: "text" };
}

function candidateIds(file: FilePanelFile, candidates: readonly FilePanelCandidate[] = builtins) {
  return resolveFilePanel({ file, candidates, associations: {} }).candidates.map(
    (candidate) => candidate.id,
  );
}

function panelId(file: FilePanelFile, candidates: readonly FilePanelCandidate[] = builtins) {
  return resolveFilePanel({ file, candidates, associations: {} }).panel?.id ?? null;
}

describe("built-in file panels", () => {
  it("uses the same built-in viewer gate on native and desktop without losing the source fallback", () => {
    for (const panel of builtins) {
      expect(isPanelEnabled(panel, true)).toBe(true);
      const core = ["builtin:html", "builtin:markdown", "builtin:source", "builtin:image"].includes(
        panel.id,
      );
      expect(isPanelEnabled(panel, false)).toBe(core);
    }
  });
  it("checks PDF MIME and magic bytes before enabling the browser viewer", () => {
    const bytes = new TextEncoder().encode("%PDF-1.7");
    expect(mediaType("pdf", bytes, "application/pdf")).toBe("application/pdf");
    expect(mediaType("pdf", bytes, "text/html")).toBeNull();
    expect(mediaType("pdf", new TextEncoder().encode("<html>"), "application/pdf")).toBeNull();
    expect(mediaType("mp4", bytes, "video/mp4")).toBeNull();
    expect(mediaType("mp3", new TextEncoder().encode("ID3"), "audio/mpeg")).toBe("audio/mpeg");
  });

  it("treats formulas, quoted line breaks and escaped quotes as text", () => {
    expect(previewRows('a,"b\nc"\r\n=1+1,"say ""hi"""', "csv")?.rows).toEqual([
      ["a", "b\nc"],
      ["=1+1", 'say "hi"'],
    ]);
    expect(previewRows('"unclosed', "csv")).toBeNull();
    expect(previewRows('{"a":1}\n{"b":2}', "jsonl")?.rows).toHaveLength(2);
    expect(previewRows("x\n".repeat(5100), "csv")?.truncated).toBe(true);
  });

  it("only offers document and media panels for matching binary files", () => {
    for (const extension of ["PDF", "mp3", "mp4", "ogg", "webm", "wav"]) {
      expect(panelId({ path: "asset." + extension, kind: "binary" })).toBe("builtin:media");
      expect(panelId(textFile("asset." + extension))).toBe("builtin:source");
    }
    expect(panelId(textFile("records.csv"))).toBe("builtin:data");
    for (const extension of ["zip", "docx", "XLSX", "pptx", "7z"]) {
      expect(panelId({ path: "report." + extension, kind: "binary" })).toBe("builtin:archive");
      expect(panelId(textFile("report." + extension))).toBe("builtin:source");
    }
    expect(panelId(textFile("flow.mmd"))).toBe("builtin:mermaid");
    expect(panelId(textFile("part.stl"))).toBe("builtin:mesh");
    expect(panelId(textFile("part.gltf"))).toBe("builtin:mesh");
    expect(panelId({ path: "part.glb", kind: "binary" })).toBe("builtin:mesh");
    expect(panelId(textFile("part.glb"))).toBe("builtin:source");
    expect(panelId(textFile("flow.mermaid"))).toBe("builtin:mermaid");
  });
  it("opens each rendered extension with its panel alone, never with Source beside it", () => {
    expect(candidateIds(textFile("README.md"))).toEqual(["builtin:markdown"]);
    expect(candidateIds(textFile("plan.html"))).toEqual(["builtin:html"]);
    expect(panelId(textFile("notes.markdown"))).toBe("builtin:markdown");
    expect(panelId(textFile("plan.html"))).toBe("builtin:html");
    expect(panelId(textFile("docs/PLAN.HTML"))).toBe("builtin:html");
    expect(panelId(textFile("plan.htm"))).toBe("builtin:html");
  });

  it("opens every other text file with Source, whatever its name", () => {
    for (const path of ["src/index.ts", "page.mdx", "index.html.erb", "Dockerfile", "LICENSE"]) {
      expect(candidateIds(textFile(path))).toEqual(["builtin:source"]);
    }
  });

  it("puts plugin panels after the built-in that claims the file, and before Source", () => {
    expect(candidateIds(textFile("README.md"), filePanelCatalog([richMarkdown]))).toEqual([
      "builtin:markdown",
      richMarkdown.id,
    ]);
    const onlyPlugin = filePanelCatalog([{ ...richMarkdown, files: { extensions: ["txt"] } }]);
    expect(candidateIds(textFile("notes.txt"), onlyPlugin)).toEqual([
      richMarkdown.id,
      "builtin:source",
    ]);
    expect(panelId(textFile("notes.txt"), onlyPlugin)).toBe(richMarkdown.id);
  });

  it("ignores a remembered Source for a file another built-in claims", () => {
    const resolution = resolveFilePanel({
      file: textFile("README.md"),
      candidates: builtins,
      associations: { "ext:md": "builtin:source" },
    });
    expect(resolution.panel?.id).toBe("builtin:markdown");
    expect(resolution.associatedPanelId).toBeNull();
  });

  it("has no Source for files that are not text", () => {
    expect(candidateIds({ path: "archive.zip", kind: "binary" })).toEqual(["builtin:archive"]);
    expect(candidateIds({ path: "unknown.bin", kind: "binary" })).toEqual([]);
  });

  it.each(["png", "jpg", "jpeg", "gif", "webp", "svg"])(
    "registers the image extension %s",
    (extension) => {
      const resolution = resolveFilePanel({
        file: { path: `/capture.${extension.toUpperCase()}`, kind: "image" },
        candidates: builtins,
        associations: { [`ext:${extension}`]: "builtin:markdown" },
      });
      expect(resolution.panel?.id).toBe("builtin:image");
      expect(
        resolveFilePanel({
          file: { path: "capture.png", kind: "binary" },
          candidates: builtins,
          associations: {},
        }).panel,
      ).toBeNull();
    },
  );
});
