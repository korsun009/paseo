import { anchor, locate, type Note } from "@/annotations/model";

const ignored =
  '[data-paseo-markdown-ignore="true"], [aria-hidden="true"], .katex-mathml, annotation, annotation-xml, button, [role="button"], svg, script, style';
const blocks =
  'p,li,pre,td,th,h1,h2,h3,h4,h5,h6,[data-paseo-markdown-tag="pre"],[data-paseo-markdown-tag="li"],[data-paseo-markdown-tag="p"]';

export function visibleText(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const points: { node: Text; start: number; end: number }[] = [];
  let text = "";
  let previous: Element | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || !node.length || node.parentElement?.closest(ignored)) continue;
    const block = node.parentElement?.closest(blocks) ?? root;
    if (previous && block !== previous && !text.endsWith("\n")) text += "\n";
    previous = block;
    const start = text.length;
    text += node.data;
    points.push({ node, start, end: text.length });
  }
  return {
    capture(range: Range) {
      let start = -1,
        end = -1;
      for (const p of points) {
        if (!range.intersectsNode(p.node)) continue;
        const left = range.startContainer === p.node ? range.startOffset : 0;
        const right = range.endContainer === p.node ? range.endOffset : p.node.length;
        if (right <= left) continue;
        if (start < 0) start = p.start + left;
        end = p.start + right;
      }
      return start >= 0 && text.slice(start, end).trim() ? anchor(text, start, end) : null;
    },
    restore(range: Note["range"]) {
      if (locate(text, range) === null) return null;
      const first = points.find((p) => p.start <= range.start && p.end > range.start);
      const last = points.find((p) => p.start < range.end && p.end >= range.end);
      if (!first || !last) return null;
      const result = document.createRange();
      result.setStart(first.node, range.start - first.start);
      result.setEnd(last.node, range.end - last.start);
      return result;
    },
  };
}
