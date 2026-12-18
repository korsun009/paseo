import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useStableEvent } from "@/hooks/use-stable-event";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { getOverlayRoot } from "@/lib/overlay-root";
import type { SelectionProps } from "./annotation";
import { visibleText } from "./annotation-range.web";
import type { Note } from "@/annotations/model";

const contents = { display: "contents" } as const;
function preserve(e: React.MouseEvent) {
  e.preventDefault();
}
export function AnnotationSelection({
  children,
  notes,
  focusId,
  onSelect,
  onChanged,
}: SelectionProps) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const id = "paseo-note-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [picked, setPicked] = useState<{ left: number; top: number; range: Note["range"] } | null>(
    null,
  );
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let frame = 0;
    function refresh() {
      if (!el) return;
      const selection = window.getSelection();
      if (
        !selection?.rangeCount ||
        selection.isCollapsed ||
        !el.contains(selection.anchorNode) ||
        !el.contains(selection.focusNode)
      ) {
        setPicked(null);
        return;
      }
      const source = selection.getRangeAt(0);
      const range = visibleText(el).capture(source);
      if (!range) {
        setPicked(null);
        return;
      }
      const rect = source.getBoundingClientRect();
      setPicked({
        range,
        left: Math.max(4, Math.min(window.innerWidth - 164, rect.left)),
        top: rect.top > 46 ? rect.top - 42 : Math.min(window.innerHeight - 42, rect.bottom + 6),
      });
    }
    const change = () => {
      const selection = window.getSelection();
      if (!el.contains(selection?.anchorNode ?? null)) {
        setPicked(null);
        cancelAnimationFrame(frame);
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(refresh);
    };
    const clear = () => setPicked(null);
    document.addEventListener("selectionchange", change);
    document.addEventListener("scroll", clear, true);
    return () => {
      document.removeEventListener("selectionchange", change);
      document.removeEventListener("scroll", clear, true);
      cancelAnimationFrame(frame);
    };
  }, []);
  useEffect(() => {
    if (!picked) return;
    const shortcut = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPicked(null);
      if ((event.ctrlKey || event.metaKey) && event.altKey && event.code === "KeyM") {
        event.preventDefault();
        onSelect(picked.range);
        setPicked(null);
      }
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [picked, onSelect]);
  useEffect(() => {
    if (!root.current || !notes.length) return;
    const model = visibleText(root.current);
    const ranges: Range[] = [];
    let focused: Range | null = null;
    for (const n of notes) {
      const r = model.restore(n.range);
      if (!r) {
        if (n.id === focusId) onChanged();
        continue;
      }
      ranges.push(r);
      if (n.id === focusId) focused = r;
    }
    if (focused) {
      const target = focused;
      const frame = requestAnimationFrame(() => {
        const scroll = root.current?.closest('[data-testid="agent-chat-scroll"]');
        if (scroll)
          scroll.scrollBy({
            top: target.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 80,
          });
        else target.startContainer.parentElement?.scrollIntoView({ block: "center" });
      });
      if (typeof Highlight !== "undefined")
        CSS.highlights.set(id + "-focus", new Highlight(target));
      return () => {
        cancelAnimationFrame(frame);
        CSS.highlights?.delete(id + "-focus");
      };
    }
    if (typeof Highlight !== "undefined") CSS.highlights.set(id, new Highlight(...ranges));
    return () => {
      CSS.highlights?.delete(id);
    };
  }, [notes, focusId, id, onChanged]);
  const add = useStableEvent(() => {
    if (picked) onSelect(picked.range);
    setPicked(null);
  });
  const location = useMemo<CSSProperties>(
    () => ({
      position: "fixed",
      pointerEvents: "auto",
      zIndex: 10000,
      left: picked?.left,
      top: picked?.top,
    }),
    [picked?.left, picked?.top],
  );
  return (
    <>
      <div ref={root} style={contents}>
        {children}
      </div>
      {notes.length
        ? createPortal(
            <style>
              {"::highlight(" +
                id +
                "){background-color:rgba(236,177,34,.24)} ::highlight(" +
                id +
                "-focus){background-color:rgba(236,177,34,.58)}"}
            </style>,
            document.head,
          )
        : null}
      {picked
        ? createPortal(
            <div
              data-paseo-markdown-ignore="true"
              style={location}
              onMouseDown={preserve}
              title="Ctrl+Alt+M"
            >
              <Button size="sm" onPress={add}>
                {t("annotations.add", { defaultValue: "Comment" })}
              </Button>
            </div>,
            getOverlayRoot(),
          )
        : null}
    </>
  );
}
