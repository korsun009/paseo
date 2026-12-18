import { describe, expect, it } from "vitest";
import { visibleText } from "./annotation-range.web";

describe("assistant annotation anchors", () => {
  it("recovers the second occurrence after remount and ignores copy controls", () => {
    const root = document.createElement("div");
    root.innerHTML =
      "<p>🍑 echo</p><button>Copy</button><p><strong>echo</strong></p><pre>tail</pre>";
    const selection = document.createRange();
    selection.setStart(root.querySelector("strong")!.firstChild!, 0);
    selection.setEnd(root.querySelector("pre")!.firstChild!, 4);
    const saved = visibleText(root).capture(selection);
    expect(saved?.quote).toBe("echo\ntail");
    root.innerHTML = "<p>🍑 echo</p><p><em>echo</em></p><pre>tail</pre>";
    const restored = visibleText(root).restore(saved!);
    expect(restored?.startContainer).toBe(root.querySelector("em")!.firstChild);
    expect(restored?.endOffset).toBe(4);
    root.querySelector("p")!.remove();
    expect(visibleText(root).restore(saved!)).toBeNull();
  });
});
