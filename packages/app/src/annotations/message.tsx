import { Fragment, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { Modal, ScrollView, Text, View } from "react-native";
import { PressHighlight } from "@/components/ui/press-highlight";
import { DismissBackdrop } from "@/components/ui/dismiss-backdrop";
import { useStableEvent } from "@/hooks/use-stable-event";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { HoverCard, HoverCardTrigger, HoverCardContent } from "@/components/ui/hover-card";
import { Button } from "@/components/ui/button";
import type { AssistantMessageItem } from "@/types/stream";
import { AnnotationSelection } from "@/assistant-selection-copy/annotation";
import { Annotations } from "./surface";
import { responseBlocks, type Note, type SentNote, type Target, type Delivery } from "./model";

const ignore = { paseoMarkdownIgnore: "true" };
function ReferenceDialog({ children, close }: { children: ReactNode; close: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal transparent visible onRequestClose={close}>
      <View style={styles.backdrop}>
        <DismissBackdrop onPress={close} label={t("common.actions.cancel")} />
        <View style={styles.dialog}>
          <ScrollView>{children}</ScrollView>
          <Button size="sm" variant="ghost" onPress={close}>
            {t("common.actions.cancel")}
          </Button>
        </View>
      </View>
    </Modal>
  );
}

function Reference({ note, reply, label }: { note: SentNote; reply: Target; label: string }) {
  const { t } = useTranslation();
  const context = useContext(Annotations);
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const toggle = useCallback(() => setExpanded((v) => !v), []);
  const show = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);
  const resolve = useStableEvent(() => context?.chat.resolve(note.id));
  const go = useStableEvent(() => {
    if (note.source === "browser_element") return;
    close();
    context?.jump({ source: note.source, noteId: note.id, back: reply });
  });
  if (!context) return null;
  const selection = "description" in note ? note.description : note.range.quote;
  const details = (
    <View style={styles.card}>
      <Text style={styles.caption}>
        {note.source === "browser_element"
          ? t("annotations.browserSnapshot", { defaultValue: "Selected browser element" })
          : (note.artifact?.path ?? t("annotations.selected", { defaultValue: "Selected" }))}
      </Text>
      <PressHighlight accessibilityRole="button" onPress={toggle}>
        <Text style={styles.body} numberOfLines={expanded ? undefined : 4}>
          {selection}
        </Text>
      </PressHighlight>
      {selection.length > 120 ? (
        <Button variant="ghost" size="sm" onPress={toggle}>
          {expanded
            ? t("annotations.less", { defaultValue: "Show less" })
            : t("annotations.more", { defaultValue: "Show more" })}
        </Button>
      ) : null}
      <Text style={styles.caption}>
        {t("annotations.comment", { defaultValue: "Your comment" })}
      </Text>
      <Text style={styles.body}>{note.comment}</Text>
      {note.source !== "browser_element" ? (
        <Button size="sm" variant="secondary" onPress={go}>
          {t("annotations.original", { defaultValue: "Go to original" })}
        </Button>
      ) : null}
      <Button size="sm" variant="ghost" onPress={resolve}>
        {note.resolved
          ? t("annotations.reopen", { defaultValue: "Reopen" })
          : t("annotations.resolve", { defaultValue: "Mark resolved" })}
      </Button>
    </View>
  );
  return (
    <View style={styles.link} dataSet={ignore}>
      <HoverCard disabled={open}>
        <HoverCardTrigger>
          <PressHighlight accessibilityRole="button" onPress={show}>
            <Text style={styles.linkText}>
              {note.resolved ? "✓ " : ""}
              {label} №{note.number}
            </Text>
          </PressHighlight>
        </HoverCardTrigger>
        <HoverCardContent placement="top">
          <ScrollView style={styles.scroll}>{details}</ScrollView>
        </HoverCardContent>
      </HoverCard>
      {open ? <ReferenceDialog close={close}>{details}</ReferenceDialog> : null}
    </View>
  );
}

function Reply({
  delivery,
  text,
  render,
}: {
  delivery: Delivery;
  text: string;
  render: (text: string, index: number) => ReactNode;
}) {
  const { t } = useTranslation();
  const { notes, marked, reply } = delivery;
  const blocks = useMemo(
    () => (marked ? responseBlocks(text, notes.length) : [{ indices: [0], text }]),
    [marked, notes, text],
  );
  if (!reply) return render(text, 0);
  const addressed = new Set(blocks.flatMap((b) => b.indices));
  const missing = notes.filter((_, idx) => !addressed.has(idx));
  const response = t("annotations.response", { defaultValue: "↩ Reply to annotation" });
  return (
    <>
      {missing.map((note) => (
        <Reference
          key={note.id}
          note={note}
          reply={reply}
          label={
            addressed.size
              ? t("annotations.missing", { defaultValue: "No separate reply" })
              : t("annotations.general", { defaultValue: "Message with annotation" })
          }
        />
      ))}
      {blocks.map((block, i) => (
        <Fragment
          key={block.indices.join(",") + ":" + block.text.slice(0, 40) + ":" + block.text.length}
        >
          {block.indices.map((index) => (
            <Reference key={notes[index].id} note={notes[index]} reply={reply} label={response} />
          ))}
          {render(block.text, i)}
        </Fragment>
      ))}
    </>
  );
}

function messageSources(sent: Delivery[], id: string | undefined, seq: number | undefined) {
  return sent.flatMap((d) =>
    d.notes
      .filter(
        (n): n is Note =>
          n.source !== "browser_element" && n.source.id === id && n.source.seq === seq,
      )
      .map((note) => ({ note, reply: d.reply })),
  );
}

function BackToReply({ changed, goBack }: { changed: boolean; goBack: () => void }) {
  const { t } = useTranslation();
  return (
    <View dataSet={ignore}>
      {changed ? (
        <Text style={styles.caption}>
          {t("annotations.changed", { defaultValue: "Original selection changed" })}
        </Text>
      ) : null}
      <Button size="sm" variant="ghost" onPress={goBack}>
        {t("annotations.back", { defaultValue: "Back to reply" })}
      </Button>
    </View>
  );
}

export function AnnotatedMessage({
  item,
  text,
  streaming,
  render,
}: {
  item?: AssistantMessageItem;
  text: string;
  streaming: boolean;
  render: (text: string, index: number) => ReactNode;
}) {
  const context = useContext(Annotations);
  const { t } = useTranslation();
  const [changed, setChanged] = useState<string>();
  const seq = item?.timelineCursor?.seq;
  const id = item?.id;
  const sent = context?.state.sent;
  const editing = context?.state.editing;
  const drafts = context?.state.drafts;
  const sources = useMemo(() => messageSources(sent ?? [], id, seq), [sent, id, seq]);
  const selected = useMemo(
    () =>
      [...sources.map((s) => s.note), ...(drafts ?? []), ...(editing ? [editing] : [])].filter(
        (n) => !n.artifact && n.source.id === id && n.source.seq === seq,
      ),
    [sources, drafts, editing, id, seq],
  );
  const visit = context?.visit;
  const focusId = visit?.source.id === id ? visit?.noteId : undefined;
  const handleChanged = useCallback(() => setChanged(focusId), [focusId]);
  const back = visit?.back;
  const goBack = useStableEvent(() => {
    if (back) context?.jump({ source: back });
  });
  const select = useStableEvent((range: Note["range"]) => {
    if (id && seq !== undefined) context?.chat.start({ id, seq }, range);
  });
  if (!context || !id || seq === undefined || streaming) return render(text, 0);
  const replies = context.state.sent.filter(
    (d) => d.reply?.id === id && d.reply.seq === seq && d.turnId === item?.turnId,
  );
  return (
    <>
      {focusId && back ? <BackToReply changed={changed === focusId} goBack={goBack} /> : null}
      <AnnotationSelection
        text={text}
        notes={selected}
        focusId={focusId}
        onChanged={handleChanged}
        onSelect={select}
      >
        {replies.length === 1 ? (
          <Reply delivery={replies[0]} text={text} render={render} />
        ) : (
          <>
            {replies.flatMap((d) =>
              d.notes.map((n) => (
                <Reference
                  key={n.id}
                  note={n}
                  reply={d.reply!}
                  label={t("annotations.general", { defaultValue: "Message with annotation" })}
                />
              )),
            )}
            {render(text, 0)}
          </>
        )}
      </AnnotationSelection>
      {sources.length ? (
        <View style={styles.row} dataSet={ignore}>
          {sources.map(({ note, reply }) => (
            <Source key={note.id} note={note} reply={reply} />
          ))}
        </View>
      ) : null}
    </>
  );
}

function Source({ note, reply }: { note: Note; reply?: Target }) {
  const context = useContext(Annotations);
  const go = useStableEvent(() => {
    if (reply) context?.jump({ source: reply });
  });
  return (
    <Button size="sm" variant="secondary" disabled={!reply} onPress={go}>
      {(note.resolved ? "✓ " : "") + "№" + note.number + " · " + (reply ? "↪ 1" : "…")}
    </Button>
  );
}
const styles = StyleSheet.create((theme) => ({
  link: { alignSelf: "flex-start", paddingVertical: theme.spacing[1] },
  linkText: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    textDecorationLine: "underline",
  },
  caption: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  body: { color: theme.colors.foreground },
  row: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[1] },
  card: { gap: theme.spacing[2], padding: theme.spacing[3] },
  scroll: { width: 320, maxHeight: 360 },
  backdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,.36)",
  },
  dialog: {
    width: "90%",
    maxWidth: 400,
    maxHeight: "80%",
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.md,
  },
}));
