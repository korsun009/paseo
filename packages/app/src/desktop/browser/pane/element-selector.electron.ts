import type { BrowserElementAttachment } from "@/attachments/types";
import type { AnnotationViewport } from "./annotation.electron";

export type BrowserElementSelection = Omit<BrowserElementAttachment, "formatted" | "comment"> & {
  attributes?: Record<string, string>;
  anchor?: string;
  viewport?: AnnotationViewport;
  visibleContent?: unknown;
};

export type ElementSelectorMode = "annotate" | "screenshot";

export type ElementSelectorOutcome =
  | { type: "selected"; mode: ElementSelectorMode; selection: BrowserElementSelection }
  | { type: "cancelled" }
  | { type: "failed"; reason: "loading" | "timeout" | "unavailable" };

export type ElementSelectorStartResult = "started" | "loading" | "unavailable";

export interface ElementSelectorWebview extends HTMLElement {
  isLoading?: () => boolean;
  executeJavaScript?: (code: string) => Promise<unknown>;
}

interface ElementSelectorSession {
  mode: ElementSelectorMode;
  token: string;
  webview: ElementSelectorWebview;
  onFinish: (outcome: ElementSelectorOutcome) => void;
  stopPolling?: () => void;
  timeoutId?: number;
}

export interface ElementSelectorController {
  start(input: {
    webview: ElementSelectorWebview;
    mode: ElementSelectorMode;
    onFinish: (outcome: ElementSelectorOutcome) => void;
  }): ElementSelectorStartResult;
  cancel(): void;
  stopForWebview(webview: ElementSelectorWebview): void;
}

export interface ElementSelectorRuntime {
  token(): string;
  install(
    webview: ElementSelectorWebview,
    sessionToken: string,
    mode: ElementSelectorMode,
  ): Promise<"installed" | "loading" | "unavailable">;
  watch(
    webview: ElementSelectorWebview,
    sessionToken: string,
    onResult: (selection: BrowserElementSelection | null) => void,
  ): () => void;
  clear(webview: ElementSelectorWebview, sessionToken: string): void;
  destroy(webview: ElementSelectorWebview, sessionToken: string): void;
  timeout(callback: () => void): number;
  cancelTimeout(timeoutId: number): void;
}

const SELECTOR_TIMEOUT_MS = 30_000;

function executeWebviewJavaScript(webview: ElementSelectorWebview, code: string): Promise<unknown> {
  if (!webview.isConnected) {
    return Promise.resolve(null);
  }
  try {
    return webview.executeJavaScript?.(code) ?? Promise.resolve(null);
  } catch (error) {
    return Promise.reject(error);
  }
}

function ignoreWebviewJavaScriptError() {}

function destroyWebviewSelector(webview: ElementSelectorWebview, sessionToken: string): void {
  const token = JSON.stringify(sessionToken);
  void executeWebviewJavaScript(
    webview,
    `if (window.__paseoSelector?.sessionToken === ${token}) window.__paseoSelector.destroy();`,
  ).catch(ignoreWebviewJavaScriptError);
}

function clearWebviewSelector(webview: ElementSelectorWebview, sessionToken: string): void {
  const token = JSON.stringify(sessionToken);
  void executeWebviewJavaScript(
    webview,
    `if (window.__paseoSelector?.sessionToken === ${token}) window.__paseoSelector.destroy(); if (window.__paseoSelectorResult?.__paseoSessionToken === ${token}) window.__paseoSelectorResult = null;`,
  ).catch(ignoreWebviewJavaScriptError);
}

function readSelectorInstallation(
  value: unknown,
  sessionToken: string,
): "installed" | "loading" | "unavailable" {
  if (value === null || typeof value !== "object") {
    return "unavailable";
  }
  if (Reflect.get(value, "sessionToken") !== sessionToken) {
    return "unavailable";
  }
  if (Reflect.get(value, "installed") === true) {
    return "installed";
  }
  return Reflect.get(value, "reason") === "document-loading" ? "loading" : "unavailable";
}

function hasFiniteBounds(
  rect: BrowserElementSelection["boundingRect"] | null | undefined,
): boolean {
  return [rect?.x, rect?.y, rect?.width, rect?.height].every(Number.isFinite);
}

function startSelectorResultPolling(input: {
  webview: ElementSelectorWebview;
  sessionToken: string;
  onResult: (selection: BrowserElementSelection | null) => void;
}): () => void {
  const { webview, sessionToken, onResult } = input;
  const token = JSON.stringify(sessionToken);
  let stopped = false;
  let timerId: number | undefined;

  const schedule = () => {
    if (!stopped) {
      timerId = window.setTimeout(poll, 200);
    }
  };
  const poll = () => {
    void (async () => {
      try {
        const raw = await executeWebviewJavaScript(
          webview,
          `JSON.stringify(window.__paseoSelectorResult?.__paseoSessionToken === ${token} ? window.__paseoSelectorResult : null)`,
        );
        if (stopped) return;
        if (raw === "null") {
          schedule();
          return;
        }
        const result = typeof raw === "string" && raw.length < 128_000 ? JSON.parse(raw) : null;
        if (!result || typeof result !== "object" || Array.isArray(result)) {
          clearWebviewSelector(webview, sessionToken);
          onResult(null);
          return;
        }
        stopped = true;
        await executeWebviewJavaScript(
          webview,
          `if (window.__paseoSelectorResult?.__paseoSessionToken === ${token}) window.__paseoSelectorResult = null;`,
        ).catch(ignoreWebviewJavaScriptError);
        const cancelled =
          result.__cancelled === true ||
          result.__paseoSessionToken !== sessionToken ||
          typeof result.url !== "string" ||
          typeof result.tag !== "string" ||
          typeof result.text !== "string" ||
          typeof result.outerHTML !== "string" ||
          typeof result.selector !== "string" ||
          !Array.isArray(result.parentChain) ||
          !hasFiniteBounds(result.boundingRect);
        delete result.__cancelled;
        delete result.__paseoSessionToken;
        onResult(cancelled ? null : { ...result, anchor: sessionToken });
      } catch {
        schedule();
      }
    })();
  };

  schedule();
  return () => {
    stopped = true;
    if (timerId !== undefined) {
      window.clearTimeout(timerId);
    }
  };
}

export function buildElementSelectorScript(
  sessionToken: string,
  mode: ElementSelectorMode = "annotate",
): string {
  const token = JSON.stringify(sessionToken);
  return `
    (function() {
      var sessionToken = ${token};
      if (document.readyState === 'loading' || !document.head || !document.documentElement) {
        return { installed: false, reason: 'document-loading', sessionToken: sessionToken };
      }
      if (window.__paseoSelector) { window.__paseoSelector.destroy(); }
      window.__paseoSelectorResult = null;
      var style = document.createElement('style');
      style.textContent = [
        '.__paseo-hover { outline: 2px solid #3b82f6 !important; outline-offset: 2px !important; cursor: crosshair !important; }',
        '.__paseo-select-mode, .__paseo-select-mode * { cursor: crosshair !important; user-select: none !important; }',
        '.__paseo-hover-label { position: fixed; z-index: 2147483647; pointer-events: none; max-width: 360px; padding: 4px 8px; border-radius: 6px; background: rgba(24,24,27,0.96); color: #fff; font: 500 11px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace; box-shadow: 0 2px 10px rgba(0,0,0,0.35); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
        '.__paseo-hover-label .__paseo-tag { color: #93c5fd; }',
        '.__paseo-hover-label .__paseo-id { color: #fca5a5; }',
        '.__paseo-hover-label .__paseo-cls { color: #fcd34d; }',
        '.__paseo-hover-label .__paseo-dim { color: #a1a1aa; margin-left: 6px; }',
        '.__paseo-hover-label .__paseo-comp { color: #86efac; margin-left: 6px; }',
      ].join('\\n');
      document.head.appendChild(style);
      document.documentElement.classList.add('__paseo-select-mode');
      var hoverLabel = document.createElement('div');
      hoverLabel.className = '__paseo-hover-label';
      hoverLabel.style.display = 'none';
      document.documentElement.appendChild(hoverLabel);
      var shield = document.createElement('div');
      shield.style.cssText = 'position:fixed!important;inset:0!important;z-index:2147483646!important;pointer-events:auto!important;cursor:crosshair!important;background:transparent!important';
      document.documentElement.appendChild(shield);
      function targetAt(e) {
        var target = document.elementsFromPoint(e.clientX, e.clientY).find(function(node) {
          return node !== shield && node !== hoverLabel && !hoverLabel.contains(node);
        });
        while (target && target.shadowRoot) {
          var inner = target.shadowRoot.elementFromPoint(e.clientX, e.clientY);
          if (!inner || inner === target || inner.getRootNode() !== target.shadowRoot) break;
          target = inner;
        }
        if (!target || e.altKey) return target;
        return target.closest('button,a[href],label,input,select,textarea,summary,[role="button"],[role="link"],[role="checkbox"],[role="menuitem"]') || target;
      }
      var last = null;
      function escapeHtml(value) {
        return String(value).replace(/[&<>"]/g, function(ch) {
          return ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : '&quot;';
        });
      }
      function describeElement(el) {
        var tag = el.tagName ? el.tagName.toLowerCase() : 'node';
        var parts = ['<span class="__paseo-tag">' + escapeHtml(tag) + '</span>'];
        var name = el.getAttribute('aria-label') || el.getAttribute('role');
        if (name) parts.push(' ' + escapeHtml(name.slice(0,80)));
        if (el.id) {
          parts.push('<span class="__paseo-id">#' + escapeHtml(el.id) + '</span>');
        }
        if (el.classList && el.classList.length) {
          var cls = Array.prototype.slice.call(el.classList, 0, 2)
            .filter(function(c) { return c.indexOf('__paseo') !== 0; })
            .map(function(c) { return '.' + escapeHtml(c); })
            .join('');
          if (cls) parts.push('<span class="__paseo-cls">' + cls + '</span>');
        }
        var comp = getReactSource(el);
        if (comp && comp.componentName) {
          parts.push('<span class="__paseo-comp">&lt;' + escapeHtml(comp.componentName) + '&gt;</span>');
        }
        var rect = el.getBoundingClientRect();
        parts.push('<span class="__paseo-dim">' + Math.round(rect.width) + '×' + Math.round(rect.height) + '</span>');
        return { html: parts.join(''), rect: rect };
      }
      function positionLabel(rect, e) {
        var lw = hoverLabel.offsetWidth || 0;
        var lh = hoverLabel.offsetHeight || 0;
        var top = rect.top - lh - 6;
        if (top < 4) top = rect.bottom + 6;
        if (top + lh > window.innerHeight - 4) top = Math.max(4, e.clientY - lh - 6);
        var left = rect.left;
        if (left + lw > window.innerWidth - 4) left = Math.max(4, window.innerWidth - lw - 4);
        if (left < 4) left = 4;
        hoverLabel.style.top = Math.round(top) + 'px';
        hoverLabel.style.left = Math.round(left) + 'px';
      }
      function onMove(e) {
        e.preventDefault();
        e.stopPropagation();
        if (last) last.classList.remove('__paseo-hover');
        var el = targetAt(e);
        if (!el) return;
        el.classList.add('__paseo-hover');
        last = el;
        try {
          var info = describeElement(el);
          hoverLabel.innerHTML = info.html;
          hoverLabel.style.display = 'block';
          positionLabel(info.rect, e);
        } catch (err) {
          hoverLabel.style.display = 'none';
        }
      }
      function buildSelector(el) {
        if (el.id) return '#' + CSS.escape(el.id);
        var path = [];
        while (el && el.nodeType === 1) {
          var seg = el.tagName.toLowerCase();
          if (el.id) { path.unshift('#' + CSS.escape(el.id)); break; }
          var sib = el, nth = 1;
          while (sib = sib.previousElementSibling) { if (sib.tagName === el.tagName) nth++; }
          seg += ':nth-of-type(' + nth + ')';
          path.unshift(seg);
          el = el.parentElement;
        }
        return path.join(' > ');
      }
      function getReactSource(el) {
        var keys = Object.keys(el);
        for (var i = 0; i < keys.length; i++) {
          if (keys[i].startsWith('__reactFiber$') || keys[i].startsWith('__reactInternalInstance$')) {
            var fiber = el[keys[i]];
            while (fiber) {
              if (fiber._debugSource) {
                return {
                  fileName: fiber._debugSource.fileName || null,
                  lineNumber: fiber._debugSource.lineNumber || null,
                  columnNumber: fiber._debugSource.columnNumber || null,
                  componentName: (fiber.type && (typeof fiber.type === 'string' ? fiber.type : fiber.type.displayName || fiber.type.name)) || null
                };
              }
              if (fiber._debugOwner) { fiber = fiber._debugOwner; }
              else if (fiber.return) { fiber = fiber.return; }
              else break;
            }
          }
        }
        return null;
      }
      function getParentChain(el, depth) {
        var chain = [];
        var cur = el.parentElement;
        for (var i = 0; i < (depth || 5) && cur; i++) {
          var desc = cur.tagName.toLowerCase();
          if (cur.id) desc += '#' + cur.id;
          if (cur.className && typeof cur.className === 'string') { var cls = cur.className.trim().replace(/  +/g, ' ').split(' ').slice(0,2).join('.'); if (cls) desc += '.' + cls; }
          chain.push(desc);
          cur = cur.parentElement;
        }
        return chain;
      }
      function getChildSummary(el, max) {
        var kids = [];
        for (var i = 0; i < Math.min(el.children.length, max || 8); i++) {
          var c = el.children[i];
          var desc = c.tagName.toLowerCase();
          if (c.id) desc += '#' + c.id;
          kids.push(desc);
        }
        if (el.children.length > (max || 8)) kids.push('...(' + el.children.length + ' total)');
        return kids;
      }
      function getRelevantStyles(el) {
        var cs = window.getComputedStyle(el);
        var pick = ['display','position','width','height','color','background-color','font-size','font-family','padding','margin','border','flex','grid-template-columns','gap','overflow','opacity','z-index'];
        var out = {};
        pick.forEach(function(p) {
          var v = cs.getPropertyValue(p);
          if (v && v !== 'none' && v !== 'normal' && v !== 'auto' && v !== '0px' && v !== 'rgba(0, 0, 0, 0)') out[p] = v;
        });
        return out;
      }
      function visibleContent(root) {
        var budget = 60;
        function visit(node, depth) {
          if (depth > 7 || --budget <= 0) return '…';
          if (node.nodeType === 3) return node.nodeValue.slice(0, 500);
          if (node.nodeType !== 1 || node.matches('script,style,template,noscript,[hidden],[aria-hidden=true],input[type=hidden]')) return null;
          if (!node.checkVisibility({opacityProperty:true,visibilityProperty:true})) return null;
          var parts = [node.localName];
          if (node.matches('input,textarea,select,iframe,canvas,object,video,audio') || node.isContentEditable ||
              node.closest('[contenteditable],[data-private],[data-sensitive],[inert],[hidden],[aria-hidden=true]') ||
              node === document.body || node === document.documentElement) return parts;
          for (var c = node.firstChild; c && budget > 0; c = c.nextSibling) {
            var value = visit(c, depth+1);
            if (value) parts.push(value);
          }
          return parts;
        }
        return visit(root, 0);
      }
      function bounds(el) {
        var r = el.getBoundingClientRect();
        return {x:Math.round(r.x), y:Math.round(r.y), width:Math.round(r.width), height:Math.round(r.height)};
      }
      function viewport() {
        var masks = [];
        function collect(root) {
          for (var node of root.querySelectorAll('*')) {
            if (node.shadowRoot) collect(node.shadowRoot);
            if (!node.matches('input,textarea,select,[contenteditable],[data-private],[data-sensitive],iframe,embed,object')) continue;
            var r = bounds(node);
            if (r.width && r.height && r.x < innerWidth && r.y < innerHeight && r.x+r.width > 0 && r.y+r.height > 0) masks.push(r);
          }
        }
        collect(document);
        if (masks.length > 200) return null;
        return {width:innerWidth, height:innerHeight, masks:masks};
      }
      function identity(node) {
        var row = node.closest('li,tr,[role=row],[role=listitem],article,[data-id],[data-key]') || node.parentElement;
        return JSON.stringify([location.href,node.localName,node.id,node.getAttribute('role'),
          node.getAttribute('aria-label'),node.getAttribute('data-testid'),node.getAttribute('href'),
          (node.textContent || '').slice(0,500), row && [row.id,row.getAttribute('data-id'),
          row.getAttribute('data-key'),(row.textContent || '').slice(0,500)]]);
      }
      function remember(node, frame) {
        var anchors = window.__paseoAnchors || (window.__paseoAnchors = new Map());
        if (anchors.size >= 100) anchors.delete(anchors.keys().next().value);
        var ref = new WeakRef(node);
        var key = identity(node);
        var snapshot = JSON.stringify([bounds(node),scrollX,scrollY,devicePixelRatio,frame]);
        // A later manual capture must not pass off a changed page as the original.
        // Watch only the current draft. The badge layer lives outside the body.
        window.__paseoFrameGuard?.disconnect();
        var changed = false;
        var guard = new MutationObserver(function() {
          changed = true;
          guard.disconnect();
        });
        guard.observe(document.body || document.documentElement, {
          subtree:true, childList:true, characterData:true, attributes:true
        });
        guard.token = sessionToken;
        window.__paseoFrameGuard = guard;
        anchors.set(sessionToken, function(checkFrame) {
          var target = ref.deref();
          if (!target || !target.isConnected || identity(target) !== key) return null;
          if (checkFrame === 'viewport' && (changed || window.__paseoFrameGuard !== guard)) return null;
          if (checkFrame && snapshot !== JSON.stringify([bounds(target),scrollX,scrollY,devicePixelRatio,viewport()])) return null;
          return target;
        });
      }
      function onClick(e) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (!e.isTrusted || e.button !== 0) return;
        var el = targetAt(e);
        if (!el) return;
        destroy();
        window.__paseoSelectorResult = { __cancelled: true, __paseoSessionToken: sessionToken };
        var annotate = ${mode === "annotate"};
        var frame = annotate ? viewport() : null;
        if (annotate) remember(el,frame);
        var result = {
          tag: el.tagName.toLowerCase(),
          text: (el.innerText || '').substring(0, 500),
          selector: buildSelector(el),
          visibleContent: annotate ? visibleContent(el) : null,
          viewport: frame,
          url: location.href,
          outerHTML: el.outerHTML.substring(0, 2000),
          computedStyles: getRelevantStyles(el),
          __paseoSessionToken: sessionToken,
          boundingRect: bounds(el),
          reactSource: getReactSource(el),
          parentChain: getParentChain(el, 5),
          children: getChildSummary(el, 8)
        };
        window.__paseoSelectorResult = result;
      }
      function onKey(e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') blockEvent(e);
        if (e.key === 'Escape') {
          destroy();
          window.__paseoSelectorResult = { __cancelled: true, __paseoSessionToken: sessionToken };
        }
      }
      function blockEvent(e) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
      }
      function destroy() {
        shield.remove();
        document.removeEventListener('dragstart', blockEvent, true);
        document.removeEventListener('mousemove', onMove, true);
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('mousedown', blockEvent, true);
        document.removeEventListener('mouseup', blockEvent, true);
        document.removeEventListener('auxclick', blockEvent, true);
        document.removeEventListener('pointerdown', blockEvent, true);
        document.removeEventListener('pointerup', blockEvent, true);
        document.removeEventListener('touchstart', blockEvent, true);
        document.removeEventListener('touchend', blockEvent, true);
        document.removeEventListener('focus', blockEvent, true);
        document.removeEventListener('submit', blockEvent, true);
        document.documentElement.classList.remove('__paseo-select-mode');
        if (last) last.classList.remove('__paseo-hover');
        if (hoverLabel.parentNode) hoverLabel.parentNode.removeChild(hoverLabel);
        style.remove();
        window.__paseoSelector = null;
      }
      document.addEventListener('dragstart', blockEvent, true);
      document.addEventListener('mousemove', onMove, true);
      document.addEventListener('click', onClick, true);
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('mousedown', blockEvent, true);
      document.addEventListener('mouseup', blockEvent, true);
      document.addEventListener('auxclick', blockEvent, true);
      document.addEventListener('pointerdown', blockEvent, true);
      document.addEventListener('pointerup', blockEvent, true);
      document.addEventListener('touchstart', blockEvent, true);
      document.addEventListener('touchend', blockEvent, true);
      document.addEventListener('focus', blockEvent, true);
      document.addEventListener('submit', blockEvent, true);
      window.__paseoSelector = { destroy: destroy, sessionToken: sessionToken };
      return { installed: true, sessionToken: sessionToken };
    })()
  `;
}

function browserSelectorRuntime(): ElementSelectorRuntime {
  let sequence = 0;
  return {
    token() {
      sequence += 1;
      return `${sequence}:${crypto.randomUUID()}`;
    },
    async install(webview, sessionToken, mode) {
      const result = await executeWebviewJavaScript(
        webview,
        buildElementSelectorScript(sessionToken, mode),
      );
      return readSelectorInstallation(result, sessionToken);
    },
    watch: (webview, sessionToken, onResult) =>
      startSelectorResultPolling({ webview, sessionToken, onResult }),
    clear: clearWebviewSelector,
    destroy: destroyWebviewSelector,
    timeout: (callback) => window.setTimeout(callback, SELECTOR_TIMEOUT_MS),
    cancelTimeout: (timeoutId) => window.clearTimeout(timeoutId),
  };
}

class ElementSelectorOwner implements ElementSelectorController {
  private current: ElementSelectorSession | null = null;

  constructor(private readonly runtime: ElementSelectorRuntime) {}

  start({
    webview,
    mode,
    onFinish,
  }: Parameters<ElementSelectorController["start"]>[0]): ElementSelectorStartResult {
    if (!webview.isConnected) return "unavailable";
    if (webview.isLoading?.()) return "loading";
    if (this.current) this.finish(this.current, { type: "cancelled" }, "clear");
    const session: ElementSelectorSession = {
      mode,
      token: this.runtime.token(),
      webview,
      onFinish,
    };
    this.current = session;
    session.timeoutId = this.runtime.timeout(() =>
      this.finish(session, { type: "failed", reason: "timeout" }, "destroy"),
    );
    void this.install(session);
    return "started";
  }

  cancel(): void {
    if (this.current) this.finish(this.current, { type: "cancelled" }, "clear");
  }

  stopForWebview(webview: ElementSelectorWebview): void {
    if (this.current?.webview === webview) {
      this.finish(this.current, { type: "cancelled" }, "destroy");
    }
  }

  private async install(session: ElementSelectorSession): Promise<void> {
    let state: "installed" | "loading" | "unavailable";
    try {
      state = await this.runtime.install(session.webview, session.token, session.mode);
    } catch {
      this.finish(session, { type: "failed", reason: "unavailable" }, "destroy");
      return;
    }
    if (this.current !== session) {
      if (state === "installed") this.runtime.destroy(session.webview, session.token);
      return;
    }
    if (state !== "installed") {
      this.finish(session, { type: "failed", reason: state }, null);
      return;
    }
    // Time out a stalled installation, never a user inspecting a live page.
    if (session.timeoutId !== undefined) this.runtime.cancelTimeout(session.timeoutId);
    session.timeoutId = undefined;
    session.stopPolling = this.runtime.watch(session.webview, session.token, (selection) =>
      this.finish(
        session,
        selection ? { type: "selected", mode: session.mode, selection } : { type: "cancelled" },
        null,
      ),
    );
  }

  private finish(
    session: ElementSelectorSession,
    outcome: ElementSelectorOutcome,
    cleanup: "clear" | "destroy" | null,
  ): boolean {
    if (this.current !== session) return false;
    session.stopPolling?.();
    session.stopPolling = undefined;
    if (session.timeoutId !== undefined) {
      this.runtime.cancelTimeout(session.timeoutId);
      session.timeoutId = undefined;
    }
    this.current = null;
    if (cleanup) this.runtime[cleanup](session.webview, session.token);
    session.onFinish(outcome);
    return true;
  }
}

export function createElementSelectorController(
  runtime: ElementSelectorRuntime = browserSelectorRuntime(),
): ElementSelectorController {
  return new ElementSelectorOwner(runtime);
}
