import { resolveFilePanel, type FilePanelCandidate } from "@/file-panels/resolve";
import type { SplitPane } from "@/stores/workspace-layout-store";
import type { WorkspaceTab } from "@/workspace-tabs/model";
import type { Artifact } from "./model";

interface ProjectedRow {
  turnId?: string;
  artifacts?: readonly Artifact[];
}

interface Observation {
  compact?: boolean;
  eligible: boolean;
  isActive: boolean;
  turnId: string | null;
  tail: readonly ProjectedRow[];
  head: readonly ProjectedRow[];
}

// Even an unselected plugin can bring up a picker. Respect remembered choices
// for temporarily unavailable panels as well as today's host catalog.
export function hasPassiveViewer(
  file: Artifact,
  candidates: readonly FilePanelCandidate[],
  associations: Readonly<Record<string, string>>,
): boolean {
  const resolution = resolveFilePanel({
    file: { path: file.path, kind: file.image ? "image" : "text" },
    candidates,
    associations,
  });
  const expected = file.image ? "builtin:image" : "builtin:html";
  if (
    resolution.candidates.length !== 1 ||
    !resolution.panel?.builtin ||
    resolution.panel.id !== expected
  )
    return false;
  const filename = file.path.split("/").at(-1);
  return [associations[resolution.selectorKey], associations["name:" + filename]].every(
    (id) => !id || id === expected,
  );
}

// Only inspect the just-closed turn. A later write can turn a single result into a gallery.
function primaryArtifact(input: Observation, turnId: string): Artifact | null {
  let result: Artifact | null = null;
  for (const lane of [input.head, input.tail]) {
    for (let i = lane.length - 1; i >= 0; i--) {
      const row = lane[i]!;
      if (row.turnId !== turnId) return result;
      if (!row.artifacts?.length) continue;
      const file = row.artifacts[0]!;
      if (result || row.artifacts.length !== 1 || !file.sourceId) return null;
      if (input.compact) {
        // Images are already visible. A snapshot expands in place, without a new disk read.
        if (file.image || !file.html || (!file.inline && !/\.html?$/i.test(file.path))) return null;
      } else if (
        file.inline ||
        !(file.image ? /\.(png|jpe?g|gif|webp)$/i : /\.html?$/i).test(file.path)
      )
        return null;
      result = file;
    }
  }
  return result;
}

/** Require a visible idle → running → idle cycle. Never queue a skipped reveal for later. */
export function createArtifactAutoReveal() {
  let armed = false;
  let previousTurn: string | undefined;
  let pending: string | null = null;
  const offered = new Set<string>();

  return (input: Observation): Artifact | null => {
    if (!input.eligible) {
      armed = false;
      pending = null;
      return null;
    }
    if (input.isActive) {
      if (armed && input.turnId) {
        if (input.turnId === previousTurn || (pending && pending !== input.turnId)) {
          armed = false;
          pending = null;
        } else {
          pending = input.turnId;
        }
      }
      return null;
    }
    const completed = pending;
    pending = null;
    armed = true;
    previousTurn = (input.head.at(-1) ?? input.tail.at(-1))?.turnId;
    if (!completed || completed !== previousTurn) return null;
    const file = primaryArtifact(input, completed);
    if (!file) return null;
    const key = file.inline ? JSON.stringify([file.path, file.sourceId]) : file.path;
    if (offered.has(key)) return null;
    offered.add(key);
    return file;
  };
}

/** A missing side pane can be created only beside a single ordinary chat pane. */
export function idleArtifactDestination(input: {
  panes: readonly SplitPane[];
  tabs: readonly WorkspaceTab[];
  focusedPaneId: string | null;
  sidePaneId: string | null | undefined;
  agentId: string;
  path: string;
}): boolean {
  const { panes, tabs, focusedPaneId, sidePaneId, agentId, path } = input;
  const chat = panes.find((pane) => pane.id === focusedPaneId);
  if (!chat || chat.hidden || chat.id === sidePaneId) return false;
  const focused = tabs.find((tab) => tab.tabId === chat.focusedTabId)?.target;
  if (focused?.kind !== "agent" || focused.agentId !== agentId) return false;
  // Background opening an existing file can retarget its source line in place.
  if (tabs.some(({ target }) => target.kind === "file" && target.path === path)) return false;
  const side = panes.find((pane) => pane.id === sidePaneId);
  if (!side) return panes.length === 1;
  if (side.hidden || side.tabIds.length !== 1) return false;
  const placeholder = tabs.find((tab) => tab.tabId === side.tabIds[0]);
  return placeholder?.target.kind === "new_tab" && placeholder.state === undefined;
}
