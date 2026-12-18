import { useContext, useEffect, useMemo, useState } from "react";
import { Text, ScrollView, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { Annotations } from "@/annotations/surface";
import { anchor, annotationVersion, type Note, type Target } from "@/annotations/model";
import { AnnotationSelection } from "@/assistant-selection-copy/annotation";
import { Button } from "@/components/ui/button";
import { useStableEvent } from "@/hooks/use-stable-event";
import type { AssistantMessageItem } from "@/types/stream";
import type { Artifact } from "./model";

export function useVisitedArtifact(origin?: AssistantMessageItem) {
  const context = useContext(Annotations);
  const visit = context?.visit;
  if (
    !context ||
    !origin ||
    !visit?.noteId ||
    visit.source.id !== origin.id ||
    visit.source.seq !== origin.timelineCursor?.seq
  )
    return;
  for (const delivery of context.state.sent) {
    const note = delivery.notes.find((n) => n.id === visit.noteId);
    if (note && "artifact" in note) return note;
  }
}

export function ArtifactAnnotation({
  file,
  origin,
  visited,
}: {
  file: Artifact;
  origin?: AssistantMessageItem;
  visited?: Note;
}) {
  const context = useContext(Annotations);
  const id = origin?.id;
  const seq = origin?.timelineCursor?.seq;
  if (!context || !id || seq === undefined) return null;
  return <AnnotationActions file={file} id={id} seq={seq} context={context} visited={visited} />;
}

interface Actions extends Target {
  file: Artifact;
  context: NonNullable<React.ContextType<typeof Annotations>>;
  visited?: Note;
}

function AnnotationActions({ file, id, seq, context, visited }: Actions) {
  const target = useMemo(() => ({ id, seq }), [id, seq]);
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [changed, setChanged] = useState(false);
  const { path, sourceId, html } = file;
  const version = useMemo(() => (html ? annotationVersion(html) : undefined), [html]);
  const { state, chat } = context;
  const matches = useMemo(() => {
    const notes: Note[] = [...state.drafts];
    if (state.editing) notes.push(state.editing);
    for (const delivery of state.sent) {
      for (const note of delivery.notes) if (note.source !== "browser_element") notes.push(note);
    }
    return notes.filter(
      (n) =>
        n.source.id === target.id &&
        n.source.seq === target.seq &&
        n.artifact?.sourceId === sourceId &&
        n.artifact.path === path &&
        n.artifact.line &&
        n.artifact.version === version,
    );
  }, [state, target.id, target.seq, path, sourceId, version]);
  const selected =
    visited?.artifact?.sourceId === sourceId && visited.artifact.path === path
      ? visited
      : undefined;
  useEffect(() => {
    if (!selected) return;
    const stale = selected.artifact?.version !== version;
    setChanged(stale);
    setOpen(!stale && !!selected.artifact?.line);
  }, [selected, version]);
  const markChanged = useStableEvent(() => setChanged(true));
  const toggle = useStableEvent(() => setOpen((value) => !value));
  const add = useStableEvent(() =>
    chat.start(target, anchor(path, 0, path.length), { path, sourceId, version }),
  );
  const select = useStableEvent((range: Note["range"]) => {
    if (!html || range.version !== version) return;
    const line = html.slice(0, range.start).split("\n").length;
    chat.start(target, range, { path, sourceId, version, line });
  });
  return (
    <>
      <View style={[styles.actions, selected && styles.selected]}>
        <Button size="sm" variant="ghost" onPress={add} disabled={state.busy || !!state.editing}>
          {t("settings.appearance.artifacts.comment")}
        </Button>
        {html ? (
          <Button size="sm" variant="ghost" onPress={toggle}>
            {open ? t("annotations.less") : t("panels.file.filePanels.builtin.source")}
          </Button>
        ) : null}
        {selected && (
          <Text style={styles.notice}>
            №{selected.number} {changed ? t("annotations.changed") : ""}
          </Text>
        )}
      </View>
      {open && html ? (
        <ScrollView style={styles.code}>
          <AnnotationSelection
            text={html}
            notes={matches}
            onSelect={select}
            onChanged={markChanged}
            focusId={selected?.id}
          >
            <Text selectable style={styles.source}>
              {html}
            </Text>
          </AnnotationSelection>
        </ScrollView>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create((theme) => ({
  actions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    paddingHorizontal: theme.spacing[2],
  },
  selected: { backgroundColor: theme.colors.surface2 },
  code: { maxHeight: 290, padding: theme.spacing[3] },
  source: {
    fontSize: theme.fontSize.code,
    fontFamily: theme.fontFamily.mono,
    color: theme.colors.foreground,
  },
  notice: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
}));
