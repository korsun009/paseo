import { isTurnBoundary } from "@/agent-stream/turn-membership";
import type { StreamItem } from "@/types/stream";
import { collectArtifacts, isGeneratingImage, type Artifact } from "./model";

interface Lane {
  tail: StreamItem[];
  head: StreamItem[];
}

function findHost(rows: readonly StreamItem[]) {
  // Prefer a reply. If there is no reply, project through the tool group's visible host.
  return (
    rows.findLast((row) => row.kind === "assistant_message") ??
    rows.findLast((row) => row.kind === "tool_call")
  );
}

interface Bundle {
  host: string;
  files: Artifact[];
  pending?: boolean;
}

function bundle(rows: readonly StreamItem[], root: string, live = false): Bundle | undefined {
  const files = collectArtifacts(rows, root);
  const pending = live && rows.some(isGeneratingImage);
  if (!files.length && !pending) return;
  const host = findHost(rows);
  if (host) return { host: host.id, files, pending: pending || undefined };
}

function indexTurns(rows: StreamItem[], root: string) {
  const closed: Bundle[] = [];
  let start = 0;
  for (let i = 1; i < rows.length; i++) {
    if (!isTurnBoundary(rows[i - 1]!, rows[i]!)) continue;
    const entry = bundle(rows.slice(start, i), root);
    if (entry) closed.push(entry);
    start = i;
  }
  return { closed, last: rows.slice(start) };
}

// Presentation only: never synthesize an assistant message, cursor or model input.
// Retain closed-turn discovery across streaming ticks and preserve unchanged row identities.
export function createArtifactProjection() {
  let source: StreamItem[] | undefined;
  let workspace: string | undefined;
  let indexed: ReturnType<typeof indexTurns> | undefined;
  const cache = new WeakMap<StreamItem, StreamItem>();
  function decorate(row: StreamItem, { files, pending }: Bundle): StreamItem {
    const prior = cache.get(row);
    if (
      prior?.artifacts?.length === files.length &&
      prior.artifactPending === pending &&
      files.every((file, i) => {
        const previous = prior.artifacts?.[i];
        return (
          previous?.path === file.path &&
          previous.sourceId === file.sourceId &&
          previous.html === file.html &&
          previous.previousHtml === file.previousHtml
        );
      })
    )
      return prior;
    const decorated = { ...row, artifacts: files, artifactPending: pending };
    cache.set(row, decorated);
    return decorated;
  }
  let previousTail: StreamItem[] | undefined;
  let positions = new Map<string, number>();
  let decoratedTail: StreamItem[] | undefined;
  let priorDecorations = new Map<number, StreamItem>();
  return (
    input: Lane,
    display: Lane,
    root: string,
    live: boolean,
    groupHost: (id: string) => string,
  ): Lane => {
    if (source !== input.tail || workspace !== root || !indexed) {
      indexed = indexTurns(input.tail, root);
      source = input.tail;
      workspace = root;
    }
    const hosts = new Map<string, Bundle>();
    // Only compare snapshots that belong to this projection. Never read a
    // mutable workspace path to reconstruct what an earlier turn displayed.
    const versions = new Map<string, string>();
    function add(entry: Bundle | undefined) {
      if (!entry) return;
      const files = entry.files.map((file) => {
        if (file.inline || !file.html) return file;
        const previousHtml = versions.get(file.path);
        versions.set(file.path, file.html);
        return previousHtml && previousHtml !== file.html ? { ...file, previousHtml } : file;
      });
      hosts.set(groupHost(entry.host), { ...entry, files });
    }
    for (const entry of indexed.closed) add(entry);
    const active = indexTurns([...indexed.last, ...input.head], root);
    for (const entry of active.closed) add(entry);
    add(bundle(active.last, root, live));
    if (!hosts.size) return display;
    // Live updates must not scan the retained timeline or copy every row.
    if (previousTail !== display.tail) {
      previousTail = display.tail;
      positions = new Map(display.tail.map((row, index) => [row.id, index]));
      decoratedTail = undefined;
    }
    const changes = new Map<number, StreamItem>();
    for (const [id, files] of hosts) {
      const index = positions.get(id);
      if (index !== undefined) changes.set(index, decorate(display.tail[index]!, files));
    }
    if (
      !decoratedTail ||
      changes.size !== priorDecorations.size ||
      Array.from(changes).some(([index, row]) => priorDecorations.get(index) !== row)
    ) {
      decoratedTail = changes.size ? display.tail.slice() : display.tail;
      for (const [index, row] of changes) decoratedTail[index] = row;
      priorDecorations = changes;
    }
    const head = display.head.map((row) => {
      const files = hosts.get(row.id);
      return files ? decorate(row, files) : row;
    });
    return { tail: decoratedTail, head };
  };
}
