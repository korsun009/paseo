const MAX_ROWS = 5000;
const MAX_CELLS = 50000;
const MAX_COLUMNS = 64;

function endsField(char: string | undefined, separator: string) {
  return char === separator || char === "\n" || char === "\r" || char === undefined;
}

function delimited(text: string, separator: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  let cells = 0;
  for (let i = 0; i <= text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === undefined) throw new Error("Unterminated quoted field");
      if (char !== '"') value += char;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = false;
    } else if (char === '"' && value === "") quoted = true;
    else if (endsField(char, separator)) {
      if (char === undefined && !value && !row.length && /[\r\n]$/.test(text)) break;
      if (++cells > MAX_CELLS || row.length >= MAX_COLUMNS) return { rows, truncated: true };
      row.push(value);
      value = "";
      if (char === separator) continue;
      if (char === "\r" && text[i + 1] === "\n") i++;
      rows.push(row);
      row = [];
      if (rows.length >= MAX_ROWS) return { rows, truncated: i + 1 < text.length };
    } else value += char;
  }
  return { rows, truncated: false };
}

export function previewRows(text: string, extension: string) {
  if (text.length > 2_000_000) return null;
  try {
    if (extension === "csv" || extension === "tsv")
      return delimited(text, extension === "csv" ? "," : "\t");
    const data: unknown =
      extension === "json"
        ? JSON.parse(text)
        : text
            .split(/\r?\n/, MAX_ROWS + 1)
            .filter((line) => line.trim())
            .map((line): unknown => JSON.parse(line));
    const entries = Array.isArray(data) ? data : [data];
    const rows: string[][] = entries
      .slice(0, MAX_ROWS)
      .map((value: unknown, i) => [String(i + 1), JSON.stringify(value)]);
    return { rows, truncated: entries.length > MAX_ROWS };
  } catch {
    return null;
  }
}
