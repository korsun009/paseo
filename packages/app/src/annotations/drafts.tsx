import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { PressHighlight } from "@/components/ui/press-highlight";
import { FormTextInput } from "@/components/ui/form-field";
import { useStableEvent } from "@/hooks/use-stable-event";
import { StyleSheet } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { useAnnotationChat } from "./store";
import type { Note } from "./model";

type Props = ReturnType<typeof useAnnotationChat> & {
  disabled: boolean;
  send: (note: Note) => Promise<void>;
};
export function AnnotationDrafts(props: Props) {
  const { chat, state } = props;
  const { t } = useTranslation();
  return (
    <>
      {state.storageError ? (
        <Text style={styles.label}>
          {t("annotations.storage", {
            defaultValue: "Annotations could not be saved or loaded on this device.",
          })}
        </Text>
      ) : null}
      {state.drafts.length ? (
        <ScrollView horizontal keyboardShouldPersistTaps="handled" style={styles.tray}>
          {state.drafts.map((note) => (
            <Chip key={note.id} chat={chat} note={note} />
          ))}
        </ScrollView>
      ) : null}
      {state.editing ? <Editor key={state.editing.id} {...props} note={state.editing} /> : null}
    </>
  );
}
function Chip({ chat, note }: { chat: Props["chat"]; note: Note }) {
  const edit = useStableEvent(() => chat.edit(note));
  return (
    <PressHighlight accessibilityRole="button" style={styles.chip} onPress={edit}>
      <Text style={styles.body} numberOfLines={1}>
        №{note.number} · {note.comment}
      </Text>
      <Text style={styles.label} numberOfLines={1}>
        {note.range.quote}
      </Text>
    </PressHighlight>
  );
}

function Editor({ chat, state, send, disabled, note }: Props & { note: Note }) {
  const { t } = useTranslation();
  const [comment, setComment] = useState(note.comment);
  const [range, setRange] = useState(note.range);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const current = { ...note, range, comment: comment.trim() };
  const blocked = state.busy || !current.comment;
  const { start, end } = selection;
  const sendNote = useStableEvent(() => void send(current));
  const save = useStableEvent(() => chat.save(current));
  const remove = useStableEvent(() => chat.remove(note.id));
  const close = useStableEvent(() => chat.edit());
  const select = useStableEvent(
    (e: { nativeEvent: { selection: { start: number; end: number } } }) =>
      setSelection(e.nativeEvent.selection),
  );
  const shorten = useStableEvent(() => {
    const quote = range.quote.slice(start, end);
    if (!quote.trim()) return;
    setRange({
      ...range,
      quote,
      start: range.start + start,
      end: range.start + end,
      before: (range.before + range.quote.slice(0, start)).slice(-32),
      after: (range.quote.slice(end) + range.after).slice(0, 32),
    });
    setSelection({ start: 0, end: 0 });
  });
  return (
    <View style={styles.editor}>
      <View style={styles.row}>
        <Text style={styles.label}>
          №{note.number} · {t("annotations.selected", { defaultValue: "Selected" })} ·{" "}
          {note.artifact?.line
            ? note.artifact.path + " · " + note.artifact.line
            : range.quote.length}
        </Text>
        {end > start && !note.artifact ? (
          <Button size="sm" variant="ghost" onPress={shorten}>
            {t("annotations.trim", { defaultValue: "Keep selection" })}
          </Button>
        ) : null}
      </View>
      <FormTextInput
        multiline
        readOnly
        initialValue={range.quote}
        resetKey={range.quote}
        inputStyle={styles.preview}
        onSelectionChange={select}
      />
      <FormTextInput
        autoFocus
        multiline
        editable={!state.busy}
        initialValue={comment}
        onChangeText={setComment}
        placeholder={t("annotations.comment", { defaultValue: "Your comment" })}
        inputStyle={styles.field}
      />
      <View style={styles.row}>
        <Button size="sm" disabled={blocked || disabled} onPress={sendNote}>
          {t("annotations.separate", { defaultValue: "Send separately" })}
        </Button>
        <Button size="sm" variant="secondary" disabled={blocked} onPress={save}>
          {t("annotations.save", { defaultValue: "Save draft" })}
        </Button>
        {state.drafts.some((d) => d.id === note.id) ? (
          <Button size="sm" variant="ghost" disabled={state.busy} onPress={remove}>
            {t("annotations.remove", { defaultValue: "Delete" })}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" disabled={state.busy} onPress={close}>
          {t("common.actions.cancel")}
        </Button>
      </View>
    </View>
  );
}
const styles = StyleSheet.create((theme) => ({
  tray: { flexGrow: 0, maxHeight: 68 },
  chip: {
    maxWidth: 210,
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.md,
    padding: theme.spacing[2],
    marginRight: theme.spacing[1],
  },
  editor: {
    padding: theme.spacing[2],
    gap: theme.spacing[1],
    backgroundColor: theme.colors.surface2,
    borderRadius: theme.borderRadius.md,
  },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: theme.spacing[1] },
  preview: { maxHeight: 80, color: theme.colors.foregroundMuted },
  field: {
    color: theme.colors.foreground,
    minHeight: 42,
    maxHeight: 110,
  },
  body: { color: theme.colors.foreground },
  label: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
}));
