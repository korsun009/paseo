import { createContext, useEffect, useMemo, useRef, useState } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import type { ChatFindProps } from "@/agent-stream/chat-find/types";
import { AssistantSelectionCopySurface } from "@/assistant-selection-copy/surface";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { planTimelinePromptJump } from "@/timeline/timeline-sync-plan";
import { useAppSettings } from "@/hooks/use-settings";
import { useStableEvent } from "@/hooks/use-stable-event";
import { confirmedAnswers, type Target } from "./model";
import { useAnnotationChat } from "./store";

interface Visit {
  source: Target;
  noteId?: string;
  back?: Target;
}
export const Annotations = createContext<
  (ReturnType<typeof useAnnotationChat> & { visit?: Visit; jump: (visit: Visit) => void }) | null
>(null);
type Props = ChatFindProps & {
  activeTurn: string | null;
  readOnly?: boolean;
  style?: StyleProp<ViewStyle>;
  onError: () => void;
};
export function AnnotationSurface(props: Props) {
  const {
    serverId,
    agentId,
    activeTurn,
    epoch,
    items,
    viewportRef,
    revealLoadedMessage,
    visibleMessageIds,
    onError,
  } = props;
  const { settings } = useAppSettings();
  const { chat, state } = useAnnotationChat(
    serverId,
    agentId,
    settings.annotationsEnabled && !props.readOnly,
  );
  const [visit, setVisit] = useState<Visit>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    setVisit(undefined);
    return () => request.current?.abort();
  }, [chat]);
  useEffect(() => {
    if (!state.sent.length) return;
    const answers = confirmedAnswers(items, state.sent, activeTurn);
    if (answers.length) chat.confirm(answers);
  }, [chat, state.sent, activeTurn, items]);
  const loaded = useStableEvent((target: Target) =>
    items.some(
      (row) =>
        row.kind === "assistant_message" &&
        row.id === target.id &&
        row.timelineCursor?.seq === target.seq,
    ),
  );
  const mounted = useStableEvent((id: string) => visibleMessageIds.has(id));
  const jump = useStableEvent(async (next: Visit) => {
    if (!epoch) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { source } = next;
    if (!loaded(source)) {
      try {
        await getHostRuntimeStore().fetchAgentTimeline(
          serverId,
          agentId,
          planTimelinePromptJump({ epoch, seq: source.seq }),
        );
      } catch {
        if (!controller.signal.aborted) onError();
        return;
      }
    }
    const deadline = Date.now() + 5000;
    function reveal() {
      if (controller.signal.aborted) return;
      if (Date.now() > deadline) {
        onError();
        return;
      }
      if (!mounted(source.id) || !loaded(source)) {
        revealLoadedMessage(source.id);
        requestAnimationFrame(reveal);
        return;
      }
      viewportRef.current?.scrollToMessage?.(source.id);
      setVisit(next);
    }
    requestAnimationFrame(reveal);
  });
  const value = useMemo(
    () => (state.ready ? { state, chat, visit, jump } : null),
    [state, chat, visit, jump],
  );
  return (
    <Annotations.Provider value={value}>
      <AssistantSelectionCopySurface style={props.style}>
        {props.children}
      </AssistantSelectionCopySurface>
    </Annotations.Provider>
  );
}
