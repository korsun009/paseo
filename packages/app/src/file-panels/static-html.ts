import { Parser } from "htmlparser2";
import { withPreviewCsp } from "./html-preview-csp";

export interface HtmlPreviewProps {
  html: string;
  testID?: string;
  trusted?: boolean;
}

export function previewDocument(html: string, trusted: boolean): string {
  if (trusted) return withPreviewCsp(html);
  try {
    return staticHtml(html);
  } catch {
    return "";
  }
}

// CSP cannot stop a frame navigating itself. Rebuild only passive elements before
// the browser sees any bytes, including speculative loads and meta refreshes.
const elements = new Set(
  "html head body style main header footer section article aside nav div p span h1 h2 h3 h4 h5 h6 hr br pre code kbd samp b strong em i u s small sup sub mark del ins abbr time q blockquote cite address figure figcaption img ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr th td details summary progress meter a label button".split(
    " ",
  ),
);
const attributes = new Set(
  "class id style title lang dir role aria-label width height alt colspan rowspan align open hidden start value min max".split(
    " ",
  ),
);
const voidElements = new Set(["hr", "br", "img", "col"]);
const policy =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'; frame-src 'none'; object-src 'none'";

function escapeText(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}

export function staticHtml(html: string): string {
  const output = [
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">`,
  ];
  let hidden = 0;
  let style = false;
  let nodes = 0;
  let fragments = 0;
  const parser = new Parser({
    onopentag(name, attrs) {
      if (++nodes > 100_000) throw new RangeError("HTML node limit");
      if (
        hidden ||
        name === "script" ||
        name === "title" ||
        name === "template" ||
        name === "iframe"
      ) {
        hidden++;
        return;
      }
      if (!elements.has(name)) return;
      style = name === "style";
      output.push("<", name);
      for (const [key, value] of Object.entries(attrs)) {
        const raster =
          name === "img" &&
          key === "src" &&
          /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,/i.test(value);
        if (!attributes.has(key) && !raster) continue;
        output.push(" ", key, '="', escapeText(value).replaceAll('"', "&quot;"), '"');
      }
      output.push(">");
    },
    ontext(text) {
      if (++fragments > 250_000) throw new RangeError("HTML fragment limit");
      if (!hidden) output.push(style ? text.replaceAll("<", "\\3c ") : escapeText(text));
    },
    onclosetag(name) {
      if (hidden) {
        hidden--;
        return;
      }
      if (name === "style") style = false;
      if (elements.has(name) && !voidElements.has(name)) output.push("</", name, ">");
    },
  });
  parser.end(html);
  return output.join("");
}
