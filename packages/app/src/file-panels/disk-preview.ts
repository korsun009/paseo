import { useEffect, useRef, useState } from "react";
import type { PluginFile } from "@getpaseo/plugin/client";

type PreviewFile = PluginFile & { readPreviewBytes?(maxBytes: number): Promise<Uint8Array> };
interface Result<T> {
  file: PreviewFile;
  value?: T;
  error?: "large" | "failed";
}

// The daemon transport is shared with the editor. Its reads are not abortable,
// so invalidate obsolete results and keep at most one read in flight per watcher.
export function useDiskPreview<T>(
  file: PreviewFile,
  budget: number,
  decode: (bytes: Uint8Array) => T,
  live: boolean,
) {
  const [result, setResult] = useState<Result<T>>({ file });
  const [revision, setRevision] = useState(0);
  const completed = useRef<{ file: PreviewFile; revision: number } | null>(null);
  useEffect(() => {
    let generation = 0;
    let active = true;
    let busy = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (!active) return;
      if (busy) {
        pending = true;
        return;
      }
      const current = generation;
      busy = true;
      try {
        const bytes =
          file.size > budget ? null : await (file.readPreviewBytes?.(budget) ?? file.readBytes());
        if (!active || current !== generation) return;
        if (!bytes || bytes.byteLength > budget) {
          setResult((old) => ({
            file,
            value: old.file === file ? old.value : undefined,
            error: "large",
          }));
        } else {
          const value = decode(bytes);
          completed.current = { file, revision };
          setResult({ file, value });
        }
      } catch {
        if (active && current === generation) {
          setResult((old) => ({
            file,
            value: old.file === file ? old.value : undefined,
            error: "failed",
          }));
        }
      } finally {
        busy = false;
        if (pending) {
          pending = false;
          void load();
        }
      }
    };
    // Pausing freezes the displayed version. Resuming catches up even when
    // the file changed while no watcher was registered.
    if (live || completed.current?.file !== file || completed.current.revision !== revision)
      void load();
    const unsubscribe = live
      ? file.watch(() => {
          generation++;
          pending = false;
          clearTimeout(timer);
          timer = setTimeout(() => void load(), 300);
        })
      : undefined;
    return () => {
      active = false;
      clearTimeout(timer);
      unsubscribe?.();
    };
  }, [file, budget, decode, live, revision]);
  return {
    value: result.file === file ? result.value : undefined,
    error: result.file === file ? result.error : undefined,
    refresh: () => setRevision((value) => value + 1),
  };
}
