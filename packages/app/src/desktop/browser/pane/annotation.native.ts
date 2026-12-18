import { Parser } from "htmlparser2";
import type { BrowserElementAttachment } from "@/attachments/types";

export function annotationSite(input: string) {
  const value = input.trim();
  if (value.length > 2048) return null;
  const match = /^https:\/\/([a-z0-9.-]+)(\/[a-z0-9._~%+/-]*)?$/i.exec(value);
  if (!match) return null;
  const host = match[1].toLowerCase();
  const labels = host.split(".");
  if (
    host.length > 253 ||
    labels.length < 2 ||
    labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
    !/^[a-z]{2,63}$/.test(labels[labels.length - 1]) ||
    /\.(localhost|local|internal|lan|home|arpa|onion|test|invalid|ts\.net)$/.test(host)
  )
    return null;
  const origin = "https://" + host;
  return { origin, url: origin + (match[2] ?? "/") };
}

const maxBytes = 1024 * 1024;

export async function readPublicHtml(
  response: Pick<Response, "ok" | "redirected" | "headers" | "body">,
) {
  if (
    !response.ok ||
    response.redirected ||
    !/^text\/html\s*(;|$)/i.test(response.headers.get("content-type") ?? "") ||
    Number(response.headers.get("content-length")) > maxBytes ||
    !response.body
  )
    throw new Error("Expected a small HTML page");

  const reader = response.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new TextDecoder().decode(bytes.subarray(0, length));
      if (length + value.length > maxBytes) {
        await reader.cancel();
        throw new RangeError("Page too large");
      }
      bytes.set(value, length);
      length += value.length;
    }
  } finally {
    reader.releaseLock();
  }
}

const passive = new Set(
  "main header footer section article aside nav div p span h1 h2 h3 h4 h5 h6 pre code kbd b strong em i u s small sup sub mark del ins time blockquote cite figure figcaption ul ol li dl dt dd table caption thead tbody tfoot tr th td a label button".split(
    " ",
  ),
);
const omit = new Set(
  "head title style script template noscript iframe object embed svg math canvas audio video option datalist".split(
    " ",
  ),
);
const privateTags = new Set("form input textarea select fieldset output dialog".split(" "));
const textBoundary = new Set(
  "main header footer section article aside nav div p h1 h2 h3 h4 h5 h6 pre li tr td th button".split(
    " ",
  ),
);

interface TextChunk {
  text: string;
}
interface Target extends Pick<BrowserElementAttachment, "tag" | "selector"> {
  children: (Target | TextChunk)[];
  index: number;
}
export type Hit = Pick<BrowserElementAttachment, "tag" | "selector" | "outerHTML" | "boundingRect">;
export interface Tap {
  id: number;
  x: number;
  y: number;
}
interface Touch {
  locationX: number;
  locationY: number;
  timestamp: number;
}

export function isShortTap(start: Touch | null, end: Touch) {
  return (
    start !== null &&
    end.timestamp >= start.timestamp &&
    end.timestamp - start.timestamp < 600 &&
    Math.hypot(end.locationX - start.locationX, end.locationY - start.locationY) <= 10
  );
}

// Android's WebMessageListener reports the serialized opaque origin. The
// legacy Android bridge and WKWebView report the document URL instead.
export function isReaderSource(url: string) {
  return url === "about:blank" || url === "null";
}

function privateElement(name: string, attrs: Record<string, string>) {
  return (
    privateTags.has(name) ||
    "contenteditable" in attrs ||
    "autocomplete" in attrs ||
    Object.keys(attrs).some((key) =>
      /^data-(private|sensitive|mask|secret|token|password|pii|redact)/i.test(key),
    ) ||
    "data-1p-ignore" in attrs ||
    /^(textbox|searchbox|combobox|spinbutton|form)$/i.test(attrs.role ?? "") ||
    /secret|password|token|private|sensitive|personal|credit.card|payment|session|one.time|(?:^|[\s_-])(otp|pin|cvv|email|phone|account|mask|redact|hidden|sr-only)(?:$|[\s_-])/i.test(
      [attrs.id, attrs.class, attrs.name, attrs["aria-label"]].join(" "),
    )
  );
}

const credentialLabel =
  /bearer|password|passwd|secret|token|api[_ -]?key|authorization|cookie|verification code|private key|парол|секрет|токен|код подтверждения|номер карты/i;
const sensitiveValue = /@|https?:|www\.|[a-z0-9_+/-]{24,}|(?:\d[\s().+-]*){6}/i;

function escapeText(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// Use one sanitized tree for both the displayed document and the attachment.
// Scan complete runs across entity and inline-tag boundaries before rendering.
export function buildReader(html: string) {
  const targets: Target[] = [];
  const roots: Target["children"] = [];
  const stack: Target[] = [];
  const path: string[] = [];
  const counts = [new Map<string, number>()];
  let run: TextChunk[] = [];
  let hidden = 0;
  let nodes = 0;
  let fragments = 0;
  let safeToCapture = true;
  let redactNext = false;

  function finishRun() {
    if (!run.length) return;
    const value = run
      .map((chunk) => chunk.text)
      .join("")
      .normalize("NFKC")
      .trim();
    const label = credentialLabel.test(value);
    if (value && (redactNext || label || sensitiveValue.test(value))) {
      safeToCapture = false;
      for (const chunk of run) chunk.text = "";
      run[0].text = "[…]";
    }
    // Labels and values may be separate rows with whitespace nodes between them.
    if (value) redactNext = label;
    run = [];
  }

  function children() {
    return stack[stack.length - 1]?.children ?? roots;
  }

  const parser = new Parser({
    onopentag(name, attrs) {
      if (++nodes > 12000 || counts.length > 100) throw new RangeError("Complex page");
      const siblings = counts[counts.length - 1];
      const index = (siblings.get(name) ?? 0) + 1;
      siblings.set(name, index);
      counts.push(new Map());
      const restricted = privateElement(name, attrs);
      if (restricted) safeToCapture = false;
      if (
        hidden ||
        restricted ||
        omit.has(name) ||
        "hidden" in attrs ||
        "inert" in attrs ||
        attrs["aria-hidden"] === "true" ||
        /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0/i.test(attrs.style ?? "")
      ) {
        hidden++;
        return;
      }
      if (name === "br" || name === "hr") children().push({ text: "\n" });
      if (!passive.has(name)) return;
      if (textBoundary.has(name)) finishRun();
      path.push(name + ":nth-of-type(" + index + ")");
      const target = {
        tag: name,
        selector: path.slice(-4).join(" "),
        index: targets.length,
        children: [],
      };
      children().push(target);
      targets.push(target);
      stack.push(target);
    },
    ontext(text) {
      if (hidden) return;
      if (++fragments > 50000) throw new RangeError("Complex text");
      const chunk = { text: text.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "") };
      run.push(chunk);
      children().push(chunk);
    },
    onclosetag(name) {
      counts.pop();
      if (hidden) hidden--;
      else if (passive.has(name)) {
        if (textBoundary.has(name)) finishRun();
        stack.pop();
        path.pop();
      }
    },
  });
  parser.end(html);
  finishRun();
  if (!targets.length) throw new Error("No readable elements");

  const output = [
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'">
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
    <style>body{font:16px/1.5 system-ui;overflow-wrap:anywhere;margin:16px}a{color:#1555ac;text-decoration:underline}button{font:inherit}pre{white-space:pre-wrap}table{max-width:100%} [data-picked]{outline:3px solid #2563eb;outline-offset:1px}</style><body>`,
  ];
  function render(node: Target | TextChunk) {
    if ("text" in node) {
      output.push(escapeText(node.text));
      return;
    }
    output.push("<", node.tag, ' data-node="', String(node.index), '">');
    node.children.forEach(render);
    output.push("</", node.tag, ">");
  }
  roots.forEach(render);
  return { html: output.join(""), targets, safeToCapture };
}

// Reserve every closing tag before spending the remaining budget on children.
function selectedHtml(root: Target) {
  let remaining = 799;
  let nodes = 0;
  let truncated = false;
  function fragment(node: Target | TextChunk): string {
    if ("text" in node) {
      let text = "";
      for (const char of node.text) {
        const escaped = escapeText(char);
        if (escaped.length > remaining) {
          truncated = true;
          return text + "…";
        }
        remaining -= escaped.length;
        text += escaped;
      }
      return text;
    }
    remaining -= node.tag.length * 2 + 5;
    if (remaining < 0 || ++nodes > 32) {
      truncated = true;
      return "…";
    }
    let html = "<" + node.tag + ">";
    for (const child of node.children) {
      html += fragment(child);
      if (truncated) break;
    }
    return html + "</" + node.tag + ">";
  }
  return fragment(root);
}

export async function captureReaderPreview(input: {
  enabled: boolean;
  safe: boolean;
  isCurrent: () => boolean;
  capture: () => Promise<string>;
}): Promise<string | undefined> {
  if (!input.enabled || !input.safe || !input.isCurrent()) return;
  try {
    const uri = await input.capture();
    if (
      input.isCurrent() &&
      uri.length <= 8_000_000 &&
      uri.startsWith("data:image/png;base64,iVBORw0KGgo")
    ) {
      return uri;
    }
  } catch {
    // A native capture failure still leaves the reviewed text attachment available.
  }
}

// A native overlay owns the gesture. Only the tap number and normalized coordinates
// cross into the page. A response can propose one indexed target for local review.
export function hitScript(tap: Tap) {
  return `(() => {
    const {id,x,y} = ${JSON.stringify(tap)};
    document.querySelector('[data-picked]')?.removeAttribute('data-picked');
    const el = document.elementFromPoint(x * innerWidth, y * innerHeight);
    const target = el?.closest('button,a') || el?.closest('[data-node]');
    if (!target) return;
    target.setAttribute('data-picked', '');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!target.hasAttribute('data-picked') || !target.contains(document.elementFromPoint(x * innerWidth, y * innerHeight))) return;
      const r = target.getBoundingClientRect();
      window.ReactNativeWebView.postMessage(JSON.stringify(
        [id, Number(target.dataset.node), r.left, r.top, r.width, r.height, innerWidth, innerHeight]
      ));
    }));
  })(); true;`;
}

function coversTap(position: number, viewport: number, offset: number, size: number) {
  const point = position * viewport;
  return (
    viewport >= 1 &&
    viewport <= 10000 &&
    size >= 1 &&
    size <= 100000 &&
    point >= offset &&
    point <= offset + size
  );
}

export function readHit(data: string, tap: Tap | null, targets: Target[]): Hit | null {
  if (!tap || typeof data !== "string" || data.length > 256) return null;
  let values: unknown;
  try {
    values = JSON.parse(data);
  } catch {
    return null;
  }
  if (!Array.isArray(values) || values.length !== 8 || !values.every(Number.isFinite)) return null;
  const [id, index, x, y, width, height, vw, vh] = values;
  if (
    id !== tap.id ||
    !Number.isSafeInteger(index) ||
    !targets[index] ||
    !coversTap(tap.x, vw, x, width) ||
    !coversTap(tap.y, vh, y, height)
  )
    return null;
  return {
    tag: targets[index].tag,
    selector: targets[index].selector,
    outerHTML: selectedHtml(targets[index]),
    boundingRect: {
      x: Math.round(x),
      y: Math.round(y),
      width: Math.round(width),
      height: Math.round(height),
    },
  };
}

export function browserAttachment(
  origin: string,
  hit: Hit | null,
  note: string,
): BrowserElementAttachment {
  const comment = note.trim();
  const tag = hit?.tag ?? "html";
  const selector = hit?.selector ?? "html";
  const outerHTML = hit?.outerHTML ?? "[HTML unavailable]";
  const boundingRect = hit?.boundingRect ?? { x: 0, y: 0, width: 0, height: 0 };
  return {
    url: origin,
    tag,
    selector,
    outerHTML,
    text: "",
    comment,
    boundingRect,
    computedStyles: {},
    reactSource: null,
    parentChain: [],
    children: [],
    formatted: [
      `<browser-element url="${origin}">`,
      `  selector: ${selector}`,
      ...(hit ? [`  size: ${boundingRect.width}x${boundingRect.height}`] : []),
      `  feedback: ${comment}`,
      `  html: ${outerHTML}`,
      "</browser-element>",
    ].join("\n"),
  };
}
