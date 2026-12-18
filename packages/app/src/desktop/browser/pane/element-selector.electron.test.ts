import { describe, expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { runInContext } from "node:vm";
import {
  annotationCaptureMode,
  safeAnnotationSelection,
  captureAnnotation,
} from "./annotation.electron";
import {
  createElementSelectorController,
  buildElementSelectorScript,
  type BrowserElementSelection,
  type ElementSelectorOutcome,
  type ElementSelectorRuntime,
  type ElementSelectorWebview,
} from "./element-selector.electron";

function selectorHarness() {
  let installed: ((state: "installed" | "loading" | "unavailable") => void) | undefined;
  let result: ((selection: BrowserElementSelection | null) => void) | undefined;
  let timeout: (() => void) | undefined;
  const cleared: string[] = [];
  const destroyed: string[] = [];
  const stopped: string[] = [];
  const cancelledTimeouts: number[] = [];
  const runtime: ElementSelectorRuntime = {
    token: () => "session-1",
    install: () =>
      new Promise((resolve) => {
        installed = resolve;
      }),
    watch: (_webview, token, onResult) => {
      result = onResult;
      return () => stopped.push(token);
    },
    clear: (_webview, token) => cleared.push(token),
    destroy: (_webview, token) => destroyed.push(token),
    timeout: (callback) => {
      timeout = callback;
      return 7;
    },
    cancelTimeout: (id) => {
      cancelledTimeouts.push(id);
      timeout = undefined;
    },
  };
  const webview = { isConnected: true, isLoading: () => false } as ElementSelectorWebview;
  return {
    runtime,
    webview,
    cleared,
    destroyed,
    stopped,
    cancelledTimeouts,
    install: (state: "installed" | "loading" | "unavailable") => installed?.(state),
    select: (selection: BrowserElementSelection | null) => result?.(selection),
    expire: () => timeout?.(),
  };
}

async function settleInstallation(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("element selector owner", () => {
  it("owns installation through selected completion", async () => {
    const harness = selectorHarness();
    const outcomes: ElementSelectorOutcome[] = [];
    const controller = createElementSelectorController(harness.runtime);

    expect(
      controller.start({
        webview: harness.webview,
        mode: "annotate",
        onFinish: (outcome) => outcomes.push(outcome),
      }),
    ).toBe("started");
    harness.install("installed");
    await settleInstallation();
    harness.expire();
    expect(outcomes).toEqual([]);
    const selection: BrowserElementSelection = {
      url: "https://example.test/form",
      selector: "#submit",
      tag: "button",
      text: "Submit",
      outerHTML: '<button id="submit">Submit</button>',
      computedStyles: {},
      boundingRect: { x: 10, y: 20, width: 80, height: 30 },
      reactSource: null,
      parentChain: ["form"],
      children: [],
    };
    harness.select(selection);

    expect(outcomes).toEqual([
      {
        type: "selected",
        mode: "annotate",
        selection,
      },
    ]);
    expect(harness.stopped).toEqual(["session-1"]);
    expect(harness.cancelledTimeouts).toEqual([7]);
  });

  it("cleans up a cancelled session even when guest installation finishes late", async () => {
    const harness = selectorHarness();
    const outcomes: ElementSelectorOutcome[] = [];
    const controller = createElementSelectorController(harness.runtime);

    controller.start({
      webview: harness.webview,
      mode: "screenshot",
      onFinish: (outcome) => outcomes.push(outcome),
    });
    controller.cancel();
    harness.install("installed");
    await settleInstallation();

    expect(outcomes).toEqual([{ type: "cancelled" }]);
    expect(harness.cleared).toEqual(["session-1"]);
    expect(harness.destroyed).toEqual(["session-1"]);
  });

  it("destroys the guest session when selection times out", () => {
    const harness = selectorHarness();
    const outcomes: ElementSelectorOutcome[] = [];
    const controller = createElementSelectorController(harness.runtime);

    controller.start({
      webview: harness.webview,
      mode: "annotate",
      onFinish: (outcome) => outcomes.push(outcome),
    });
    harness.expire();

    expect(outcomes).toEqual([{ type: "failed", reason: "timeout" }]);
    expect(harness.destroyed).toEqual(["session-1"]);
  });
});

describe("browser annotations", () => {
  it("selects the button under an icon, rejects synthetic clicks and drops a recycled row", async () => {
    const dom = new JSDOM(
      '<ul><li>Row A<button id="save:1"><svg><path/></svg>Save</button></li></ul>',
      {
        url: "https://example.org/items",
        runScripts: "outside-only",
      },
    );
    const { document } = dom.window;
    if (document.readyState === "loading") {
      await new Promise<void>((resolve) =>
        document.addEventListener("DOMContentLoaded", () => resolve()),
      );
    }
    const guest = dom.getInternalVMContext();
    try {
      // JSDOM has no layout or trusted mouse input. Drive the installed listener with
      // a known hit stack, leaving native DOM traversal and teardown intact.
      runInContext(
        `
        window.CSS = {escape: id => id.replace(':', String.fromCharCode(92) + ':')};
        Element.prototype.checkVisibility = () => true;
        document.elementsFromPoint = () => [document.querySelector('path')];
        const listen = document.addEventListener.bind(document);
        document.addEventListener = (name, callback, options) => {
          if (name === 'click') window.pick = callback;
          listen(name,callback,options);
        };
      `,
        guest,
      );
      expect(runInContext(buildElementSelectorScript("choice"), guest).installed).toBe(true);
      document.querySelector("button")?.click();
      expect(dom.window.__paseoSelectorResult).toBeNull();
      runInContext(
        `pick({isTrusted:true, button:0, preventDefault(){},stopPropagation(){},stopImmediatePropagation(){}})`,
        guest,
      );
      const selected = dom.window.__paseoSelectorResult;
      expect(selected.tag).toBe("button");
      expect(selected.selector).toBe("#save\\:1");
      const resolve = () => runInContext("window.__paseoAnchors.get('choice')(false)", guest);
      expect(resolve()).toBe(document.querySelector("button"));
      document.querySelector("li")!.firstChild!.textContent = "Row B";
      expect(resolve()).toBeNull();
      expect(document.documentElement.classList.contains("__paseo-select-mode")).toBe(false);
    } finally {
      dom.window.close();
    }
  });

  const selection: BrowserElementSelection = {
    tag: "button",
    selector: "#private",
    text: "hidden",
    outerHTML: '<button onclick="secret()">hidden</button>',
    url: "https://user:password@example.org/private?token=secret#key",
    parentChain: ["body#private"],
    children: ["span#private"],
    computedStyles: { color: "red" },
    boundingRect: { x: 8, y: 12, width: 120, height: 24 },
    reactSource: null,
    anchor: "pick-1",
    visibleContent: ["button", ["span", "Save <file>"], ["input", "secret"], ["script", "secret"]],
    viewport: { width: 800, height: 600, masks: [] },
  };

  it("respects capture opt-out even when using ordinary browser attachments", () => {
    expect(annotationCaptureMode(false, false)).toBe("none");
    expect(annotationCaptureMode(false, true)).toBe("element");
    expect(annotationCaptureMode(true, true)).toBe("viewport");
    expect(annotationCaptureMode(true, false)).toBe("none");
  });

  it("rebuilds bounded inert HTML instead of forwarding guest markup, styles and credentials", () => {
    const safe = safeAnnotationSelection(selection);
    expect(safe.outerHTML).toBe("<button><span>Save &lt;file&gt;</span><input></button>");
    expect(safe.url).toBe("https://example.org");
    expect(JSON.stringify(safe)).not.toMatch(/hidden|secret|private|password|onclick|red/);
    expect(
      safeAnnotationSelection({ ...selection, visibleContent: ["input", "password"], tag: "input" })
        .text,
    ).toBe("");
  });

  it("never invokes capture when off and discards a late frame after replacement", async () => {
    const calls: unknown[] = [];
    let active = true;
    const input = {
      selection,
      isCurrent: () => active,
      verify: async () => true,
      capture: async (rect: unknown) => {
        calls.push(rect);
        active = false;
        return "data:image/png;base64,AAAA";
      },
    };
    expect(await captureAnnotation({ ...input, mode: "none" })).toBeNull();
    expect(calls).toEqual([]);
    expect(await captureAnnotation({ ...input, mode: "viewport" })).toBeNull();
    expect(calls).toEqual([{ x: 0, y: 0, width: 800, height: 600 }]);
    active = true;
    expect(await captureAnnotation({ ...input, mode: "element", capture: async () => "B" })).toBe(
      "B",
    );
  });
});
