// @vitest-environment jsdom

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FileHtmlPreview } from "./html-preview.web";

describe("FileHtmlPreview on web", () => {
  afterEach(cleanup);
  it("loads a changed document in a new frame", () => {
    const view = render(<FileHtmlPreview html="<h1>First plan</h1>" testID="preview" />);
    const firstFrame = view.getByTestId("preview");

    view.rerender(<FileHtmlPreview html="<h1>Changed plan</h1>" testID="preview" />);
    const changedFrame = view.getByTestId("preview");

    expect(changedFrame).not.toBe(firstFrame);
    expect(changedFrame.getAttribute("srcdoc")).toContain("Changed plan");
  });

  it("uses a sandboxed document even above the desktop URL limit", () => {
    window.paseoDesktop = { platform: "linux" };
    try {
      // Percent encoding puts this document over the limit even though its source is smaller.
      const html = `<h1>Slides</h1><p>${" ".repeat(750_000)}</p>`;
      const view = render(<FileHtmlPreview html={html} testID="preview" />);

      expect(view.getByTestId("preview").getAttribute("sandbox")).toBe("");
      expect(view.getByTestId("preview").getAttribute("srcdoc")).toContain(html);
      view.rerender(<FileHtmlPreview html="<h1>Slides</h1>" trusted testID="preview" />);
      expect(view.getByTestId("preview").getAttribute("sandbox")).toBe("allow-scripts");
    } finally {
      delete window.paseoDesktop;
    }
  });

  it("removes navigations, external resources and executable content by default", () => {
    const html =
      '<meta http-equiv=refresh content="0;url=https://bad"><link rel=dns-prefetch href="//bad"><script>alert(1)</script><a href="//bad">text</a><img src="//bad" onerror="bad()"><iframe srcdoc="bad"></iframe><style>p{color:red}</style><p>ok</p>';
    const view = render(<FileHtmlPreview html={html} testID="safe" />);
    const doc = view.getByTestId("safe").getAttribute("srcdoc");
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain("<style>p{color:red}</style><p>ok</p>");
    expect(doc).not.toMatch(/bad|script>|alert|refresh|href=/i);
  });
});
