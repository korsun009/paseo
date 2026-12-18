import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { FormTextInput } from "@/components/ui/form-field";
import { useStableEvent } from "@/hooks/use-stable-event";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import { Button } from "@/components/ui/button";
import { anchor, type Note } from "@/annotations/model";

export interface SelectionProps {
  children: ReactNode;
  text: string;
  notes: Note[];
  focusId?: string;
  onSelect: (range: Note["range"]) => void;
  onChanged: () => void;
}
export function AnnotationSelection({ children, text, onSelect }: SelectionProps) {
  const [picking, setPicking] = useState(false);
  const [range, setRange] = useState({ start: 0, end: 0 });
  const { t } = useTranslation();
  const toggle = useStableEvent(() => setPicking(!picking));
  const select = useStableEvent(
    (e: { nativeEvent: { selection: { start: number; end: number } } }) =>
      setRange(e.nativeEvent.selection),
  );
  const add = useStableEvent(() => {
    onSelect(anchor(text, range.start, range.end));
    setPicking(false);
  });
  return (
    <>
      {children}
      {picking ? (
        <View>
          <FormTextInput
            multiline
            inputStyle={styles.preview}
            readOnly
            initialValue={text}
            resetKey={text}
            onSelectionChange={select}
          />
          <Button size="sm" disabled={!text.slice(range.start, range.end).trim()} onPress={add}>
            {t("annotations.add", { defaultValue: "Comment" })}
          </Button>
        </View>
      ) : null}
      <Button size="sm" variant="ghost" onPress={toggle}>
        {picking
          ? t("common.actions.cancel")
          : t("annotations.pick", { defaultValue: "Select text to comment" })}
      </Button>
    </>
  );
}
const styles = StyleSheet.create((theme) => ({
  preview: {
    maxHeight: 220,
    color: theme.colors.foreground,
    backgroundColor: theme.colors.surface2,
  },
}));
