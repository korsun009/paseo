import { elements } from "./xml";
import { ArchiveLimit, InvalidArchive, officeReader, readZip } from "./zip";

export type Row =
  | { kind: "entry"; path: string; size: number }
  | { kind: "text"; text: string }
  | { kind: "slide"; index: number }
  | { kind: "sheet"; name: string }
  | { kind: "cell"; address: string; text: string };

type Append = (row: Row) => void;

function paragraphs(xml: string, root: string, append: Append) {
  let line = "";
  for (const tag of elements(xml, root)) {
    if (!tag.closing) continue;
    if (tag.name === "t") line += tag.text;
    if (tag.name === "br") line += "\n";
    if (tag.name === "tab") line += "\t";
    if (tag.name === "p" && line) {
      append({ kind: "text", text: line });
      line = "";
    }
  }
}

function sharedStrings(xml: string) {
  const strings: string[] = [];
  let value = "";
  for (const tag of elements(xml, "sst")) {
    if (!tag.closing) continue;
    if (tag.name === "t") value += tag.text;
    if (tag.name === "si") {
      strings.push(value);
      value = "";
    }
  }
  return strings;
}

function cells(xml: string, strings: string[], append: Append) {
  let address = "";
  let type = "";
  let value = "";
  for (const tag of elements(xml, "worksheet")) {
    if (tag.name === "c" && tag.attrs) {
      address = tag.attrs.get("r") ?? "";
      type = tag.attrs.get("t") ?? "";
      value = "";
    }
    if (!tag.closing) continue;
    if (tag.name === "v") value = tag.text;
    if (tag.name === "t" && type === "inlineStr") value += tag.text;
    if (tag.name !== "c" || !value) continue;
    if (!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(address)) throw new InvalidArchive();
    if (type === "s") {
      if (!/^\d+$/.test(value) || strings[Number(value)] === undefined) throw new InvalidArchive();
      value = strings[Number(value)];
    }
    append({ kind: "cell", address, text: value });
  }
}

function relationships(rels: string, folder: string, allowed: RegExp) {
  const paths = new Map<string, string>();
  for (const { name, attrs } of elements(rels, "Relationships")) {
    if (name !== "Relationship" || !attrs || attrs.get("TargetMode") === "External") continue;
    const id = attrs.get("Id");
    const target = attrs.get("Target") ?? "";
    const relative = target.startsWith("/" + folder + "/")
      ? target.slice(folder.length + 2)
      : target;
    if (!id || !allowed.test(relative)) continue;
    if (paths.has(id)) throw new InvalidArchive();
    paths.set(id, folder + "/" + relative);
  }
  return paths;
}

async function parts(read: ReturnType<typeof officeReader>, slides: boolean) {
  const folder = slides ? "ppt" : "xl";
  const root = slides ? "presentation" : "workbook";
  const element = slides ? "sldId" : "sheet";
  const allowed = slides ? /^slides\/slide\d+\.xml$/ : /^worksheets\/sheet\d+\.xml$/;
  const rels = await read(folder + "/_rels/" + root + ".xml.rels");
  const paths = relationships(rels, folder, allowed);
  const ordered: { path: string; title: string }[] = [];
  for (const { name, attrs } of elements(await read(folder + "/" + root + ".xml"), root)) {
    if (name !== element || !attrs) continue;
    if (attrs.has("state") && attrs.get("state") !== "visible") continue;
    const path = paths.get(attrs.get("r:id") ?? "");
    const title = attrs.get("name") ?? "";
    if (!path || (!slides && !title)) throw new InvalidArchive();
    if (ordered.length >= 100 || title.length > 255) throw new ArchiveLimit();
    ordered.push({ path, title });
  }
  if (!ordered.length) throw new InvalidArchive();
  return ordered;
}

export async function previewArchive(
  bytes: Uint8Array,
  extension: string,
  signal: AbortSignal,
): Promise<Row[]> {
  if (signal.aborted) throw new InvalidArchive();
  const entries = readZip(bytes);
  if (extension === "zip") return entries.map(({ path, size }) => ({ kind: "entry", path, size }));
  const read = officeReader(bytes, entries, signal);
  const rows: Row[] = [];
  let remaining = 512 * 1024;
  function append(row: Row) {
    if ("text" in row) {
      if (row.text.length > 32768) throw new ArchiveLimit();
      remaining -= row.text.length;
    }
    if (remaining < 0 || rows.length >= 10000) throw new ArchiveLimit();
    rows.push(row);
  }
  if (extension === "docx") {
    paragraphs(await read("word/document.xml"), "document", append);
  } else if (extension === "pptx") {
    const slides = await parts(read, true);
    for (const [index, slide] of slides.entries()) {
      append({ kind: "slide", index: index + 1 });
      paragraphs(await read(slide.path), "sld", append);
    }
  } else if (extension === "xlsx") {
    const sheets = await parts(read, false);
    const shared = "xl/sharedStrings.xml";
    const strings = entries.some((entry) => entry.path === shared)
      ? sharedStrings(await read(shared))
      : [];
    for (const sheet of sheets) {
      append({ kind: "sheet", name: sheet.title });
      cells(await read(sheet.path), strings, append);
    }
  } else {
    throw new InvalidArchive();
  }
  return rows;
}
