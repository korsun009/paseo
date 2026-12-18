import { ArchiveLimit, InvalidArchive } from "./zip";

function decode(value: string) {
  return value.replace(/&(?:amp;|lt;|gt;|quot;|apos;|#x[\da-fA-F]{1,6};|#\d{1,7};)?/g, (entity) => {
    switch (entity) {
      case "&amp;":
        return "&";
      case "&lt;":
        return "<";
      case "&gt;":
        return ">";
      case "&quot;":
        return '"';
      case "&apos;":
        return "'";
      case "&":
        throw new InvalidArchive();
    }
    const hex = entity[2] === "x";
    const point = Number.parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
    if (!point || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff))
      throw new InvalidArchive();
    return String.fromCodePoint(point);
  });
}

function attributes(source: string) {
  const values = new Map<string, string>();
  const attribute = /\s+([\w:.-]+)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y;
  while (attribute.lastIndex < source.length) {
    const match = attribute.exec(source);
    if (!match || values.has(match[1])) throw new InvalidArchive();
    values.set(match[1], decode(match[2] ?? match[3]));
    if (values.size > 128) throw new ArchiveLimit();
  }
  return values;
}

function* tokens(xml: string) {
  let tags = 0;
  let offset = 0;
  if (xml.startsWith("<?xml ")) {
    offset = xml.indexOf("?>") + 2;
    if (offset < 2 || offset > 512) throw new InvalidArchive();
  }
  while (offset < xml.length) {
    const start = xml.indexOf("<", offset);
    const text = xml.slice(offset, start < 0 ? xml.length : start);
    if (start < 0) {
      if (text.trim()) throw new InvalidArchive();
      break;
    }
    const end = xml.indexOf(">", start);
    if (end < 0) throw new InvalidArchive();
    if (++tags > 120000 || end - start > 16384) throw new ArchiveLimit();
    const tag = xml.slice(start + 1, end).trimEnd();
    offset = end + 1;
    const closing = tag.startsWith("/");
    const empty = tag.endsWith("/");
    const body = tag.slice(Number(closing), empty ? -1 : undefined).trimEnd();
    const qualified = /^[\w.-]+(?::[\w.-]+)?/.exec(body)?.[0];
    if (!qualified) throw new InvalidArchive();
    const name = qualified.slice(qualified.indexOf(":") + 1);
    yield { name, qualified, closing, empty, body, text };
  }
}

// Restricted OOXML subset. Only leaf text and literal attributes reach consumers.
// No DTDs, processing instructions, includes, entity declarations or document objects.
export function* elements(xml: string, root: string) {
  const stack: string[] = [];
  let started = false;
  for (const { name, qualified, closing, empty, body, text } of tokens(xml)) {
    if (!stack.length && text.trim()) throw new InvalidArchive();
    if (closing) {
      if (body !== qualified || stack.pop() !== qualified || empty) throw new InvalidArchive();
      yield { name, closing, text: decode(text), attrs: undefined };
      continue;
    }
    if (!stack.length && (started || name !== root)) throw new InvalidArchive();
    started = true;
    const attrs = attributes(body.slice(qualified.length));
    yield { name, closing, text: "", attrs };
    if (empty) yield { name, closing: true, text: "", attrs: undefined };
    else stack.push(qualified);
    if (stack.length > 64) throw new ArchiveLimit();
  }
  if (!started || stack.length) throw new InvalidArchive();
}
