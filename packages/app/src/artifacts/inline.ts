import { fromMarkdown } from "mdast-util-from-markdown";
import type { AssistantMessageItem } from "@/types/stream";

// Avoid parsing large transcripts a second time on the rendering path.
const MAX_INLINE = 512 * 1024;
const memo = new WeakMap<AssistantMessageItem, string[]>();

export function inlineDocuments(item: AssistantMessageItem): readonly string[] {
  const { text } = item;
  if (
    text.length > MAX_INLINE ||
    !/<\/html\s*>/i.test(text) ||
    !/(?:`{3,}|~{3,})html\b/i.test(text)
  )
    return [];
  const cached = memo.get(item);
  if (cached) return cached;
  const documents: string[] = [];
  for (const node of fromMarkdown(text).children) {
    if (node.type !== "code" || node.lang?.toLowerCase() !== "html" || !node.position) continue;
    if (!/^\s*(?:<!doctype\s+html[^>]*>\s*)?<html\b[^>]*>[\s\S]*<\/html\s*>\s*$/i.test(node.value))
      continue;
    // Markdown treats an unterminated fence as a valid code node while streaming.
    const raw = text.slice(node.position.start.offset, node.position.end.offset);
    const fence = raw.match(/^(`{3,}|~{3,})/u)?.[1];
    if (
      !fence ||
      !raw
        .slice(raw.lastIndexOf("\n") + 1)
        .trim()
        .startsWith(fence)
    )
      continue;
    documents.push(node.value);
    if (documents.length === 3) break;
  }
  memo.set(item, documents);
  return documents;
}
