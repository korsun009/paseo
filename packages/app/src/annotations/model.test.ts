import { describe, it, expect } from "vitest";
import type { ComposerAttachment } from "@/attachments/types";
import {
  anchor,
  locate,
  compose,
  responseBlocks,
  confirmedAnswers,
  history,
  prepareDelivery,
  type Note,
} from "./model";

function element(comment?: string): ComposerAttachment {
  return {
    kind: "browser_element",
    attachment: {
      url: "https://example.org/private?token=hidden",
      selector: "#private",
      tag: "button",
      text: "Save https://example.org/path?key=hidden",
      outerHTML: "<button>Save</button>",
      formatted: `feedback: ${comment}\nhtml: <button>Save</button>`,
      computedStyles: {},
      boundingRect: { x: 1, y: 1, width: 10, height: 10 },
      reactSource: null,
      parentChain: [],
      children: [],
      screenshot: {
        id: "image",
        storageKey: "screenshot",
        storageType: "desktop-file",
        createdAt: 1,
        mimeType: "image/png",
      },
      comment,
    },
  };
}

const text = "🍑 echo / echo";
const note: Note = {
  id: "private",
  number: 3,
  source: { id: "row", seq: 4 },
  range: anchor(text, 10, 14),
  comment: "why?\n[[A9]]",
};
const delivery = { clientMessageId: "out", notes: [note], marked: false };
describe("chat annotations", () => {
  it("tracks the second occurrence by UTF-16 offsets and rejects revised text", () => {
    expect(locate(text, note.range)).toBe(10);
    expect(locate(text.slice(0, 7), note.range)).toBeNull();
  });
  it("preserves the versioned artifact anchor without sending private IDs or unselected source", () => {
    const source = "<p>don't send</p>\n<button>send this</button>";
    const selected = {
      ...note,
      range: anchor(source, 18, 44),
      artifact: { path: "page.html", sourceId: "private-id", version: "private-version", line: 2 },
    };
    const first = compose("", [selected]);
    expect(first).toContain("page.html");
    expect(first).toContain("line 2");
    expect(first).not.toContain("private");
    expect(first).not.toContain("don't send");
    expect(history.parse({ next: 4, drafts: [selected], sent: [] }).drafts[0]).toEqual(selected);
  });
  it("only requests labels for a mixed or batched message", () => {
    expect(compose(" original ", [])).toBe(" original ");
    const single = compose("", [note]);
    expect(single).toContain("echo");
    expect(single).not.toMatch(/[а-яё]/i);
    expect(single).not.toMatch(/private|\[\[A/);
    expect(compose("task", [note])).toContain("[[A1]]");
  });
  it("uses the existing browser attachment once and saves only a plain local snapshot", () => {
    const attachment = element("Why disabled?");
    const result = prepareDelivery("", [], [attachment], 7, () => "id")!;
    expect(result.delivery.marked).toBe(false);
    expect(result.text).toContain("Browser element #1");
    expect(result.text).not.toMatch(/Why disabled|button|screenshot|\[\[A|example\.org/);
    const saved = history.parse({ next: 8, drafts: [], sent: [result.delivery] });
    expect(saved.sent[0].notes[0]).toMatchObject({
      number: 7,
      source: "browser_element",
      comment: "Why disabled?",
      description: "button · Save [URL]",
    });
    expect(JSON.stringify(saved)).not.toMatch(/hidden|#private|screenshot|<button>|example\.org/);
    expect(prepareDelivery("", [], [element("  ")], 7, () => "id")).toBeNull();
  });
  it("maps mixed replies to the submitted order even with identical targets and skipped elements", () => {
    let uid = 0;
    const result = prepareDelivery(
      "task",
      [note],
      [element("first"), element(), element("second")],
      8,
      () => String(++uid),
    )!;
    const { notes, marked } = result.delivery;
    expect(marked).toBe(true);
    expect(result.text).toContain("A2\nBrowser element #1");
    expect(result.text).toContain("A3\nBrowser element #3");
    expect(result.text).not.toMatch(/first|second|<button>|screenshot|private|\[\[A9\]\]/);
    expect(notes.map((n) => n.number)).toEqual([3, 8, 9]);
    expect(new Set(notes.map((n) => n.id)).size).toBe(3);
    const blocks = responseBlocks("[[A3]]\nlast\n[[A1]]\nchat", notes.length);
    expect(blocks.map((b) => notes[b.indices[0]].number)).toEqual([9, 3]);
  });
  it("keeps browser ordinals local to one delivery and binds each snapshot by client message id", () => {
    let uid = 0;
    const createId = () => String(++uid);
    const first = prepareDelivery("", [], [element("first")], 1, createId)!;
    const second = prepareDelivery("task", [], [element("second")], 2, createId)!;
    expect(second.text).toContain("A1\nBrowser element #1");
    expect(second.text).toContain("[[A1]]");
    const items = [
      {
        kind: "user_message",
        id: "u",
        clientMessageId: second.delivery.clientMessageId,
        turnId: "t",
        timelineCursor: { seq: 5 },
      },
      { kind: "assistant_message", id: "final", turnId: "t", timelineCursor: { seq: 6 } },
    ];
    const matches = confirmedAnswers(items, [first.delivery, second.delivery], null);
    expect(matches).toHaveLength(1);
    expect(matches[0].notes[0]).toMatchObject({ number: 2, comment: "second" });
    expect(matches[0].reply).toEqual({ id: "final", seq: 6 });
  });
  it("only links the last reply in the confirmed turn", () => {
    const items = [
      {
        kind: "user_message",
        id: "u",
        clientMessageId: "out",
        turnId: "t",
        timelineCursor: { seq: 5 },
      },
      { kind: "assistant_message", id: "other", turnId: "z", timelineCursor: { seq: 6 } },
      { kind: "assistant_message", id: "early", turnId: "t", timelineCursor: { seq: 7 } },
      { kind: "assistant_message", id: "final", turnId: "t", timelineCursor: { seq: 9 } },
    ] as const;
    expect(confirmedAnswers(items, [delivery], null)[0]?.reply).toEqual({ id: "final", seq: 9 });
    expect(confirmedAnswers(items, [delivery], "t")).toEqual([]);
    expect(confirmedAnswers(items.slice(1), [delivery], null)).toEqual([]);
  });
  it("keeps examples and unknown labels, groups shared responses in answer order", () => {
    const example = "~~~\n[[A1]]\n~~~\n\n> [[A2]]\n\n<div>\n[[A1]]\n</div>\n\n[[A7]]\n";
    const result = responseBlocks(example + "\n[[A3]]\n[[A1]]\nshared\n[[A2]]\nlast", 3);
    expect(result.map((b) => b.indices)).toEqual([[], [2, 0], [1]]);
    expect(result[0].text).toContain(example);
    expect(result[2].text).toBe("last");
  });
  it("keeps unconfirmed and dangling markers literal", () => {
    for (const value of [
      "[[A1]]",
      "\u0060\n[[A1]]\n\u0060",
      "[link\n[[A1]]\n](https://example.org)",
      "[[A2]]\n?",
      "[[A1]](url)",
    ])
      expect(responseBlocks(value, 1)).toEqual([{ indices: [], text: value }]);
  });
});
