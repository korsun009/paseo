import { describe, expect, it } from "vitest";
import { filePanelCatalog } from "@/file-panels/catalog";
import type { WorkspaceTab } from "@/workspace-tabs/model";
import { createArtifactAutoReveal, idleArtifactDestination, hasPassiveViewer } from "./auto-reveal";

const page = { path: "report.html", sourceId: "write", image: false };
const photo = { path: "photo.png", sourceId: "generate", image: true };
const row = { turnId: "new", artifacts: [page] };
const idle = { eligible: true, isActive: false, turnId: null, head: [], tail: [] };
const running = { ...idle, isActive: true, turnId: "new" };
const finished = { ...idle, tail: [row] };

describe("automatic viewer choice", () => {
  it("only allows a sole built-in preview without a conflicting association", () => {
    const panels = filePanelCatalog([]);
    expect(hasPassiveViewer(page, panels, {})).toBe(true);
    expect(hasPassiveViewer(photo, panels, {})).toBe(true);
    expect(hasPassiveViewer(page, panels, { "ext:html": "plugin:other" })).toBe(false);
    expect(hasPassiveViewer(page, panels, { "name:report.html": "plugin:other" })).toBe(false);
    expect(hasPassiveViewer(page, [], {})).toBe(false);
  });

  it("never invokes a plugin picker, even when the built-in panel is preferred", () => {
    const plugin = { id: "plugin:other", builtin: false, files: { extensions: ["html"] } };
    const panels = filePanelCatalog([plugin]);
    expect(hasPassiveViewer(page, panels, {})).toBe(false);
    expect(hasPassiveViewer(page, panels, { "ext:html": "builtin:html" })).toBe(false);
    expect(hasPassiveViewer(photo, panels, {})).toBe(true);
  });
});

describe("artifact auto-reveal", () => {
  it("waits for the observed turn to settle and consumes its result once", () => {
    const observe = createArtifactAutoReveal();
    expect(observe(idle)).toBeNull();
    expect(observe({ ...running, turnId: null })).toBeNull();
    expect(observe({ ...running, head: [row] })).toBeNull();
    expect(observe(finished)).toEqual(page);
    expect(observe(finished)).toBeNull();
    observe({ ...running, turnId: "edit" });
    expect(observe({ ...idle, head: [{ ...row, turnId: "edit" }] })).toBeNull();
  });

  it("expands only complete HTML snapshots on compact screens without opening another tab", () => {
    for (const artifact of [
      photo,
      page,
      { ...page, html: "<html></html>" },
      { ...page, inline: true, html: "<html></html>" },
    ]) {
      const observe = createArtifactAutoReveal();
      observe({ ...idle, compact: true });
      observe({ ...running, compact: true });
      const result = observe({
        ...finished,
        compact: true,
        tail: [{ ...row, artifacts: [artifact] }],
      });
      expect(result).toEqual("html" in artifact ? artifact : null);
    }
  });

  it("ignores initial history, an already running turn and replay of the current tail", () => {
    const observe = createArtifactAutoReveal();
    observe(running);
    expect(observe(finished)).toBeNull();
    observe(running);
    expect(observe(finished)).toBeNull();
    expect(createArtifactAutoReveal()(finished)).toBeNull();
  });

  it("does not catch up after losing eligibility, cancellation or a turn switch", () => {
    for (const interruption of [
      { ...running, eligible: false },
      { ...running, turnId: "other" },
      { ...finished, eligible: false },
    ]) {
      const observe = createArtifactAutoReveal();
      observe(idle);
      observe(running);
      observe(interruption);
      expect(observe(finished)).toBeNull();
    }
  });

  it("checks only the latest turn across both lanes and leaves ambiguous results in the gallery", () => {
    for (const artifacts of [
      [],
      [page, photo],
      [{ ...page, inline: true }],
      [{ ...page, path: "example.zip" }],
    ]) {
      const observe = createArtifactAutoReveal();
      observe(idle);
      observe(running);
      expect(
        observe({ ...idle, tail: [{ ...row, turnId: "old" }], head: [{ ...row, artifacts }] }),
      ).toBeNull();
    }
    const observe = createArtifactAutoReveal();
    observe(idle);
    observe(running);
    expect(
      observe({ ...idle, tail: [{ ...row, artifacts: [photo] }], head: [{ turnId: "new" }] }),
    ).toEqual(photo);
  });
});

describe("artifact destination", () => {
  const chat = { id: "main", focusedTabId: "chat", tabIds: ["chat"] };
  const side = { id: "side", focusedTabId: "slot", tabIds: ["slot"] };
  const agent: WorkspaceTab = {
    tabId: "chat",
    target: { kind: "agent", agentId: "a" },
    createdAt: 0,
  };
  const blank: WorkspaceTab = { tabId: "slot", target: { kind: "new_tab" }, createdAt: 0 };
  const existing: WorkspaceTab = {
    tabId: "file",
    target: { kind: "file", path: page.path, lineStart: 10 },
    createdAt: 0,
  };
  const input = {
    panes: [chat, side],
    tabs: [agent, blank],
    focusedPaneId: chat.id,
    sidePaneId: side.id,
    agentId: "a",
    path: page.path,
  };

  it("allows an empty right pane or a new split next to the only chat pane", () => {
    expect(idleArtifactDestination(input)).toBe(true);
    expect(
      idleArtifactDestination({ ...input, panes: [chat], tabs: [agent], sidePaneId: null }),
    ).toBe(true);
  });

  it("leaves other chats, hidden panes, work in progress and existing source lines alone", () => {
    for (const change of [
      { agentId: "b" },
      { focusedPaneId: side.id },
      { sidePaneId: null },
      { panes: [chat, { ...side, hidden: true }] },
      { panes: [chat, { ...side, tabIds: ["slot", "other"] }] },
      { tabs: [agent, { ...blank, state: { draft: true } }] },
      { tabs: [agent, { ...existing, tabId: "slot" }], path: "other.html" },
      { tabs: [agent, blank, existing] },
    ]) {
      expect(idleArtifactDestination({ ...input, ...change })).toBe(false);
    }
  });
});
