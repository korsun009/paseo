export interface Output {
  path: string;
  removed?: boolean;
  content?: string;
  generated?: boolean;
}

const memo = new WeakMap<object, Output[]>();

// An edit usually carries fragments. Only a complete single add hunk from
// /dev/null has enough information to display the original document.
function addedPage(lines: string[], start: number) {
  const match = /^@@ -0,0 \+1(?:,(\d+))? @@$/.exec(lines[start] ?? "");
  if (!match) return;
  const count = Number(match[1] ?? 1);
  if (!count || count > lines.length - start - 1) return;
  const body: string[] = [];
  for (let i = 1; i <= count; i++) {
    const line = lines[start + i]!;
    if (!line.startsWith("+")) return;
    body.push(line.slice(1));
  }
  const next = lines[start + 1 + count];
  if (next === "\\ No newline at end of file") return body.join("\n");
  if (next && !next.startsWith("diff --git ")) return;
  return body.join("\n") + "\n";
}

function gitChanges(lines: string[]) {
  const results: Output[] = [];
  for (let i = 0; i < lines.length && results.length < 256; i++) {
    const header = lines[i]!;
    if (!header.startsWith("diff --git a/")) continue;
    const before = lines[i + 1];
    const after = lines[i + 2];
    if (!before || !after) continue;
    const from = before.startsWith("--- a/") ? before.slice(6) : null;
    const to = after.startsWith("+++ b/") ? after.slice(6) : null;
    if (!from && before !== "--- /dev/null") continue;
    if (!to && after !== "+++ /dev/null") continue;
    // A +++ line can be ordinary hunk text. Require the exact paired
    // file header produced by the mapper, even for paths containing spaces.
    if (header !== "diff --git a/" + (from ?? to) + " b/" + (to ?? from)) continue;
    if (from && from !== to) results.push({ path: from, removed: true });
    if (to) {
      const content = !from && /\.html?$/i.test(to) ? addedPage(lines, i + 3) : undefined;
      results.push({ path: to, content });
    }
  }
  return results;
}

export function editOutputs(detail: { filePath: string; unifiedDiff?: string }): Output[] {
  const cached = memo.get(detail);
  if (cached) return cached;
  const diff = detail.unifiedDiff;
  if (!diff) return [{ path: detail.filePath }];
  const changes = diff.length <= 512 * 1024 ? gitChanges(diff.split(/\r?\n/)) : [];
  if (!changes.length) {
    const removed = /^(?:diff --git [^\n]*\n)?--- [^\n]*\n\+\+\+ \/dev\/null\r?(?:\n|$)/.test(diff);
    changes.push({ path: detail.filePath, removed });
  }
  memo.set(detail, changes);
  return changes;
}
