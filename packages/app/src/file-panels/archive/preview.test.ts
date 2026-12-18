import assert from "node:assert/strict";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { it } from "vitest";
import { ArchiveLimit, InvalidArchive, MAX_ARCHIVE_BYTES, readZip, officeReader } from "./zip";
import { previewArchive } from "./preview";

function archive(parts: Record<string, string>, compressed = false) {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [path, content] of Object.entries(parts)) {
    const name = Buffer.from(path);
    const raw = Buffer.from(content);
    const bytes = compressed ? deflateRawSync(raw) : raw;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(compressed ? 8 : 0, 8);
    header.writeUInt32LE(crc32(raw), 14);
    header.writeUInt32LE(bytes.length, 18);
    header.writeUInt32LE(raw.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, bytes);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    header.copy(entry, 6, 4);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += header.length + name.length + bytes.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  const directory = Buffer.concat(central);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

it("lists ZIP paths and sizes without inflating any member", () => {
  const zip = archive({ "папка/": "", "папка/file": "text" }, true);
  zip[30 + Buffer.byteLength("папка/")] = 255;
  const entries = readZip(zip);
  assert.deepEqual(
    entries.map(({ path, size }) => [path, size]),
    [
      ["папка/", 0],
      ["папка/file", 4],
    ],
  );
  assert.deepEqual(readZip(archive({})), []);
});

it("reads deflated DOCX runs, entities and paragraphs as inert text", async () => {
  const zip = archive(
    {
      "word/document.xml":
        '<?xml version="1.0"?><w:document xmlns:w="word"><w:body><w:p><w:r><w:t>Привет &amp; </w:t><w:t>&lt;img/&gt;</w:t></w:r></w:p><w:p><w:t>&#x41;</w:t></w:p></w:body></w:document>',
      "word/vbaProject.bin": "ignored",
    },
    true,
  );
  const result = await previewArchive(zip, "docx", new AbortController().signal);
  assert.deepEqual(result, [
    { kind: "text", text: "Привет & <img/>" },
    { kind: "text", text: "A" },
  ]);
});

it("follows slide order and ignores unrelated external relationships", async () => {
  const zip = archive({
    "ppt/presentation.xml":
      '<p:presentation><p:sldIdLst><p:sldId r:id="b"/><p:sldId r:id="a"/></p:sldIdLst></p:presentation>',
    "ppt/_rels/presentation.xml.rels":
      '<Relationships><Relationship Id="a" Target="slides/slide1.xml"/><Relationship Id="b" Target="/ppt/slides/slide2.xml"/><Relationship TargetMode="External" Target="https://invalid.example"/></Relationships>',
    "ppt/slides/slide1.xml": "<p:sld><a:p><a:t>Last</a:t></a:p></p:sld>",
    "ppt/slides/slide2.xml": "<p:sld><a:p><a:t>First</a:t></a:p></p:sld>",
  });
  assert.deepEqual(await previewArchive(zip, "pptx", new AbortController().signal), [
    { kind: "slide", index: 1 },
    { kind: "text", text: "First" },
    { kind: "slide", index: 2 },
    { kind: "text", text: "Last" },
  ]);
});

const workbook = {
  "xl/workbook.xml": '<workbook><sheets><sheet name="A &amp; B" r:id="b"/></sheets></workbook>',
  "xl/_rels/workbook.xml.rels":
    '<Relationships><Relationship Id="b" Target="worksheets/sheet2.xml"/></Relationships>',
};

it("shows sparse cell addresses, shared strings, inline text and cached values only", async () => {
  const zip = archive(
    {
      ...workbook,
      "xl/sharedStrings.xml": "<sst><si><r><t>Hi</t></r><r><t>!</t></r></si></sst>",
      "xl/worksheets/sheet2.xml":
        '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>=1+1</t></is></c><c r="E1"><f>1+1</f><v>42</v></c><c r="F1"><f>42+42</f></c></row></sheetData></worksheet>',
    },
    true,
  );
  assert.deepEqual(await previewArchive(zip, "xlsx", new AbortController().signal), [
    { kind: "sheet", name: "A & B" },
    { kind: "cell", address: "A1", text: "Hi!" },
    { kind: "cell", address: "C1", text: "=1+1" },
    { kind: "cell", address: "E1", text: "42" },
  ]);
});

it("rejects unsafe names, excessive depth, truncated archives and ZIP64 counts", () => {
  for (const path of ["../out", "a//b", "C:\\file", "/absolute", "a/../b", "\u202eexe"]) {
    assert.throws(() => readZip(archive({ [path]: "" })), InvalidArchive);
  }
  assert.throws(() => readZip(archive({ ["a/".repeat(33)]: "" })), ArchiveLimit);
  assert.throws(() => readZip(archive({ file: "1" }).subarray(0, -1)), InvalidArchive);
  const empty = archive({});
  empty.writeUInt16LE(65535, 10);
  assert.throws(() => readZip(empty), ArchiveLimit);
  assert.throws(() => readZip(new Uint8Array(MAX_ARCHIVE_BYTES + 1)), ArchiveLimit);
});

it("rejects an incorrect CRC and stops if deflate exceeds the declared length", async () => {
  const part = "word/document.xml";
  const xml = "<document><p><t>Hello</t></p></document>";
  const signal = new AbortController().signal;
  const corrupt = archive({ [part]: xml });
  corrupt[30 + part.length] ^= 1;
  await assert.rejects(previewArchive(corrupt, "docx", signal), InvalidArchive);
  const zip = archive({ [part]: xml }, true);
  const directory = zip.readUInt32LE(zip.length - 6);
  zip.writeUInt32LE(1, directory + 24);
  zip.writeUInt32LE(1, 22);
  await assert.rejects(previewArchive(zip, "docx", signal), ArchiveLimit);
});

it("fails closed on DTDs, mismatched markup, excessive nesting and unbounded expansion", async () => {
  const signal = new AbortController().signal;
  for (const xml of [
    '<!DOCTYPE document [<!ENTITY x SYSTEM "file:///test">]><document/>',
    "<document><p></document>",
    "<document><p><t>&custom;</t></p></document>",
    "<document>" + "<p>".repeat(65) + "</p>".repeat(65) + "</document>",
    "<document>" + "x".repeat(200000) + "</document>",
  ]) {
    const zip = archive({ "word/document.xml": xml }, true);
    await assert.rejects(previewArchive(zip, "docx", signal));
  }
});

it("does not follow external sheets or open other archive formats", async () => {
  const zip = archive({
    ...workbook,
    "xl/_rels/workbook.xml.rels":
      '<Relationships><Relationship Id="b" TargetMode="External" Target="worksheets/sheet2.xml"/></Relationships>',
    "xl/worksheets/sheet2.xml": "<worksheet/>",
  });
  for (const ext of ["xlsx", "7z", "docx", "pptx"]) {
    await assert.rejects(previewArchive(zip, ext, new AbortController().signal), InvalidArchive);
  }
});

it("constrains native inflate to one member, checks the result and discards late replies", async () => {
  const text = "<document>ok</document>";
  const zip = archive({ part: text }, true);
  const controller = new AbortController();
  const entries = readZip(zip);
  let cap = 0;
  const read = officeReader(zip, entries, controller.signal, async (data, max) => {
    cap = max;
    assert.equal(data.length, entries[0]!.packed);
    return inflateRawSync(data, { maxOutputLength: max });
  });
  assert.equal(await read("part"), text);
  assert.equal(cap, text.length);
  const wrong = officeReader(
    zip,
    entries,
    controller.signal,
    async () => new Uint8Array(text.length),
  );
  await assert.rejects(wrong("part"), InvalidArchive);
  const later = read("part");
  controller.abort();
  await assert.rejects(later);
});

it("stops a pending Office read on cancellation", async () => {
  const controller = new AbortController();
  const task = previewArchive(
    archive({ "word/document.xml": "<document/>" }, true),
    "docx",
    controller.signal,
  );
  controller.abort();
  await assert.rejects(task);
});

it("rejects encryption, conflicting local metadata, and overlapping members", () => {
  const encrypted = archive({ file: "1" });
  encrypted.writeUInt16LE(1, encrypted.readUInt32LE(encrypted.length - 6) + 8);
  encrypted.writeUInt16LE(1, 6);
  assert.throws(() => readZip(encrypted), InvalidArchive);
  const mismatch = archive({ file: "1" });
  mismatch.writeUInt32LE(42, 22);
  assert.throws(() => readZip(mismatch), InvalidArchive);
  const overlap = archive({ first: "1", second: "2" });
  const directory = overlap.readUInt32LE(overlap.length - 6);
  overlap.writeUInt32LE(2, 18);
  overlap.writeUInt32LE(2, 22);
  overlap.writeUInt32LE(2, directory + 20);
  overlap.writeUInt32LE(2, directory + 24);
  assert.throws(() => readZip(overlap), InvalidArchive);
});

it("limits rendered text even when many cells reuse one shared string", async () => {
  const zip = archive({
    ...workbook,
    "xl/sharedStrings.xml": "<sst><si><t>" + "x".repeat(8192) + "</t></si></sst>",
    "xl/worksheets/sheet2.xml":
      "<worksheet><sheetData><row>" +
      Array.from({ length: 65 }, (_, i) => '<c r="A' + (i + 1) + '" t="s"><v>0</v></c>').join("") +
      "</row></sheetData></worksheet>",
  });
  await assert.rejects(previewArchive(zip, "xlsx", new AbortController().signal), ArchiveLimit);
});
