import { strict as assert } from "node:assert";
import { runInContext } from "node:vm";
import { JSDOM } from "jsdom";
import { describe, it } from "vitest";
import {
  annotationSite,
  buildReader,
  browserAttachment,
  captureReaderPreview,
  hitScript,
  isReaderSource,
  isShortTap,
  readHit,
  readPublicHtml,
} from "./annotation.native";

describe("native website annotation", () => {
  it("only opens explicit HTTPS hostnames, without credentials or URL parameters", () => {
    assert.deepEqual(annotationSite(" https://WWW.Example.com/blog/path "), {
      origin: "https://www.example.com",
      url: "https://www.example.com/blog/path",
    });
    for (const value of [
      "example.com",
      "http://example.com",
      "https://user:pass@example.com",
      "file:///data",
      "javascript:alert(1)",
      "https://localhost",
      "https://a.local",
      "https://a.internal",
      "https://[::1]",
      "https://127.0.0.1",
      "https://0x7f.1",
      "https://example.com:6767",
      "https://example.com?token=val",
      "https://example.com/#fragment",
      "https://example.com\\@other.com",
      "https://example.com/\nabc",
      "https://example%2ecom",
    ])
      assert.equal(annotationSite(value), null, value);
  });

  it("rebuilds passive markup and indexes repeated buttons without guest attributes", () => {
    const reader = buildReader(`
      <meta http-equiv=refresh content="1;url=file:///secret">
      <script>alert('secret')</script><style>body{background:url(secret)}</style>
      <button onclick="secret()">First</button><button data-i="0">Next</button>
      <input value="secret"><textarea>secret</textarea><div hidden>secret</div>
      <iframe src="secret"></iframe><span contenteditable>secret</span>
      <a href="tel:123">&lt;img src=x&gt;</a>`);
    assert.doesNotMatch(reader.html, /secret|onclick|tel:|<script|<iframe|<img|<input/);
    assert.match(reader.html, /&lt;img src=x/);
    assert.match(reader.html, /default-src 'none'/);
    assert.equal(reader.targets[1]?.selector, "button:nth-of-type(2)");
    assert.throws(() => buildReader("<div>".repeat(5000)));
  });

  it("rejects unsolicited, stale, malformed or off-target replies", () => {
    assert.equal(isReaderSource("https://example.com"), false);
    assert.ok(isReaderSource("about:blank"));
    assert.ok(isReaderSource("null"));
    const { targets } = buildReader("<button>Next</button>");
    const tap = { id: 7, x: 0.3, y: 0.4 };
    const good = "[7,0,20,30,40,20,100,100]";
    assert.equal(readHit(good, null, targets), null);
    for (const data of [
      "{}",
      "bad",
      "[6,0,20,30,40,20,100,100]",
      "[7,1,20,30,40,20,100,100]",
      "[7,0,90,30,40,20,100,100]",
      "[7,0,20,30,1e999,20,100,100]",
      '[7,0,20,30,40,20,100,100,"submit"]',
      " ".repeat(512) + good,
    ])
      assert.equal(readHit(data, tap, targets), null);
    assert.equal(readHit(good, tap, targets)?.tag, "button");
  });

  it("requires a short stationary native gesture", () => {
    const start = { timestamp: 120, locationX: 16, locationY: 32 };
    assert.equal(isShortTap(null, start), false);
    assert.equal(isShortTap(start, { ...start, locationX: 48 }), false);
    assert.equal(isShortTap(start, { ...start, timestamp: 1000 }), false);
    assert.equal(isShortTap(start, { ...start, timestamp: 230, locationY: 33 }), true);
  });

  it("hits the second button through its label without dispatching a click or trusting message text", () => {
    const page = buildReader(
      "<button>First</button><button><span>Save &amp; close</span></button>",
    );
    const dom = new JSDOM(page.html, { runScripts: "outside-only" });
    try {
      const { document } = dom.window;
      const button = document.querySelectorAll("button")[1];
      let clicks = 0;
      let reply = "";
      button.addEventListener("click", () => clicks++);
      document.elementFromPoint = () => document.querySelector("span");
      Object.defineProperty(button, "getBoundingClientRect", {
        value: () => ({ left: 0, top: 0, width: 200, height: 200 }),
      });
      Object.assign(dom.window, {
        requestAnimationFrame: (cb: () => void) => cb(),
        ReactNativeWebView: {
          postMessage: (data: string) => {
            reply = data;
          },
        },
      });
      const tap = { id: 5, x: 0.1, y: 0.1 };
      runInContext(hitScript(tap), dom.getInternalVMContext());
      assert.equal(clicks, 0);
      assert.equal(document.querySelector("[data-picked]"), button);
      assert.doesNotMatch(reply, /Save/);
      const hit = readHit(reply, tap, page.targets);
      assert.equal(hit?.selector, "button:nth-of-type(2)");
      assert.equal(hit?.outerHTML, "<button><span>Save &amp; close</span></button>");
    } finally {
      dom.window.close();
    }
  });

  it("includes the reviewed fragment and comment without the path, unrelated text or image", () => {
    const site = annotationSite("https://example.com/private")!;
    const reader = buildReader("<p>Welcome <b>back</b></p><p>secret</p>");
    const hit = readHit("[1,0,0,0,80,40,100,100]", { id: 1, x: 0.1, y: 0.2 }, reader.targets);
    assert.ok(hit);
    const item = browserAttachment(site.origin, hit, "  Move up  ");
    assert.equal(item.comment, "Move up");
    assert.equal(item.outerHTML, "<p>Welcome <b>back</b></p>");
    assert.match(item.formatted, /feedback: Move up\n  html: <p>Welcome <b>back<\/b><\/p>/);
    assert.doesNotMatch(JSON.stringify(item), /secret|private|screenshot/);
    const manual = browserAttachment(site.origin, null, "Header");
    assert.doesNotMatch(manual.formatted, /size:|screenshot/);
    assert.match(manual.formatted, /HTML unavailable/);
  });

  it("omits private subtrees and redacts split credentials before rendering or copying", () => {
    const reader = buildReader(`<article><p>Public</p>
      <form><button>secret form</button></form>
      <span data-private>secret field</span><div class="user-password">secret value</div>
      <p>tok&#101;n: <b>abc123</b></p><p>name&#64;<em>example.com</em></p>
      <p>пароль: значение</p><p>https://site.org/path?key=secret</p>
      <div role="textbox">secret editor</div></article>`);
    const hit = readHit("[1,0,0,0,80,40,100,100]", { id: 1, x: 0.1, y: 0.2 }, reader.targets);
    assert.ok(hit);
    for (const html of [reader.html, hit.outerHTML]) {
      assert.match(html, /Public/);
      assert.doesNotMatch(html, /secret|abc123|example.com|значение|site.org|<form/);
    }
    assert.equal(reader.safeToCapture, false);
  });

  it("keeps a bounded, closed fragment for a large target", () => {
    const reader = buildReader("<article><p>" + "Sample text. ".repeat(200) + "</p></article>");
    const hit = readHit("[1,0,0,0,80,40,100,100]", { id: 1, x: 0.1, y: 0.2 }, reader.targets);
    assert.ok(hit && hit.outerHTML.length <= 800);
    assert.match(hit.outerHTML, /^<article><p>Sample text.*…<\/p><\/article>$/);
  });

  it("never invokes capture on opt-out or unsafe content, and discards late results", async () => {
    const page = buildReader("<p>Public</p>");
    const image = "data:image/png;base64,iVBORw0KGgo=";
    let calls = 0;
    let current = true;
    const options = {
      enabled: true,
      safe: page.safeToCapture,
      isCurrent: () => current,
      capture: async () => {
        calls++;
        return image;
      },
    };
    assert.equal(await captureReaderPreview({ ...options, enabled: false }), undefined);
    assert.equal(await captureReaderPreview({ ...options, safe: false }), undefined);
    assert.equal(calls, 0);
    const old = captureReaderPreview(options);
    current = false;
    assert.equal(await old, undefined);
    assert.equal(await captureReaderPreview(options), undefined);
    assert.equal(calls, 1);
    current = true;
    assert.equal(await captureReaderPreview(options), image);
    assert.equal(
      await captureReaderPreview({ ...options, capture: async () => "file:///private" }),
      undefined,
    );
    assert.equal(
      await captureReaderPreview({
        ...options,
        capture: async () => {
          throw new Error();
        },
      }),
      undefined,
    );
  });

  it("redacts a credential on the next line, including through whitespace and markup", () => {
    const page = buildReader(
      "<section><p>Пароль</p> \n <div><b>qwerty</b></div><p data-pii>hidden name</p><p>Public</p></section>",
    );
    assert.equal(page.safeToCapture, false);
    assert.doesNotMatch(page.html, /qwerty|hidden name/);
    assert.match(page.html, /Public/);
  });

  it("limits the HTML stream even without a content length", async () => {
    const response = new Response("a".repeat(1_100_000), {
      headers: { "content-type": "text/html" },
    });
    await assert.rejects(readPublicHtml(response));
    await assert.rejects(readPublicHtml(new Response("text")));
    assert.equal(
      await readPublicHtml(
        new Response("ok", { headers: { "content-type": "text/html; charset=utf-8" } }),
      ),
      "ok",
    );
  });
});
