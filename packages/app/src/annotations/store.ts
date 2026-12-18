import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useSyncExternalStore } from "react";
import { useSessionStore } from "@/stores/session-store";
import { generateMessageId } from "@/types/stream";
import type { ComposerAttachment } from "@/attachments/types";
import { prepareDelivery, history, type History, type Note, type Delivery } from "./model";

type State = History & { editing?: Note; ready: boolean; busy: boolean; storageError?: boolean };
function createChat(key: string) {
  let state: State = { next: 1, drafts: [], sent: [], ready: false, busy: false };
  let loading = false;
  let pending = Promise.resolve();
  const listeners = new Set<() => void>();
  function update(patch: Partial<State>, persist = true) {
    state = { ...state, ...patch };
    listeners.forEach((fn) => fn());
    if (!persist || !state.ready) return;
    const { next, drafts, sent } = state;
    pending = pending
      .then(() => AsyncStorage.setItem(key, JSON.stringify({ next, drafts, sent })))
      .catch(() => update({ storageError: true }, false));
  }
  return {
    snapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    load() {
      if (loading || !key) return;
      loading = true;
      void AsyncStorage.getItem(key)
        .then((raw) => {
          update({ ...(raw ? history.parse(JSON.parse(raw)) : {}), ready: true }, false);
          return undefined;
        })
        .catch(() => update({ storageError: true }, false));
    },
    edit(note?: Note) {
      if (!state.busy && (!note || !state.editing)) update({ editing: note }, false);
    },
    start(source: Note["source"], range: Note["range"], artifact?: Note["artifact"]) {
      if (!state.busy && state.ready && !state.editing)
        update(
          {
            editing: {
              id: generateMessageId(),
              number: state.next,
              source,
              range,
              artifact,
              comment: "",
            },
          },
          false,
        );
    },
    save(note: Note) {
      if (state.busy || !note.comment.trim()) return;
      const drafts = state.drafts.filter((n) => n.id !== note.id);
      update({
        next: Math.max(state.next, note.number + 1),
        editing: undefined,
        drafts: [...drafts, note].sort((a, b) => a.number - b.number),
      });
    },
    remove(id: string) {
      if (!state.busy)
        update({ drafts: state.drafts.filter((n) => n.id !== id), editing: undefined });
    },
    resolve(id: string) {
      update({
        sent: state.sent.map((d) => ({
          ...d,
          notes: d.notes.map((n) => (n.id === id ? { ...n, resolved: !n.resolved } : n)),
        })),
      });
    },
    confirm(answers: Delivery[]) {
      const sent = state.sent.map((d) => {
        const found = answers.find((a) => a.clientMessageId === d.clientMessageId);
        return found?.reply && (!d.reply || found.reply.seq > d.reply.seq)
          ? { ...d, turnId: found.turnId, reply: found.reply }
          : d;
      });
      if (sent.some((d, i) => d !== state.sent[i])) update({ sent });
    },
    begin(text: string, attachments: ComposerAttachment[], separate?: Note) {
      if (state.busy || !state.ready) return null;
      const prepared = prepareDelivery(
        text,
        separate ? [separate] : state.drafts,
        attachments,
        state.next,
        generateMessageId,
      );
      if (!prepared) return null;
      const { delivery } = prepared;
      const { notes } = delivery;
      update({ busy: true }, false);
      return {
        text: prepared.text,
        clientMessageId: delivery.clientMessageId,
        finish(ok: boolean) {
          if (!state.busy) return;
          if (!ok) {
            update({ busy: false }, false);
            return;
          }
          update({
            busy: false,
            next: Math.max(state.next, ...notes.map((n) => n.number + 1)),
            editing: undefined,
            drafts: state.drafts.filter((n) => !notes.some((sent) => sent.id === n.id)),
            sent: [...state.sent, delivery],
          });
        },
      };
    },
  };
}
const chats = new Map<string, ReturnType<typeof createChat>>();
export function useAnnotationChat(serverId: string, agentId: string, enabled: boolean) {
  const scope = useSessionStore((s) => {
    if (!enabled) return "";
    const session = s.sessions[serverId];
    const cursor = session?.agentTimelineCursor?.get(agentId);
    const agent = session?.agents?.get(agentId) ?? session?.agentDetails?.get(agentId);
    if (!cursor || !agent || !session?.client) return "";
    return (
      "paseo:annotations:v1:" +
      JSON.stringify([
        serverId,
        agent.workspaceId,
        agentId,
        cursor.epoch,
        cursor.activeSegmentStartSeq ?? 0,
      ])
    );
  });
  let chat = chats.get(scope);
  if (!chat) {
    chat = createChat(scope);
    chats.set(scope, chat);
  }
  const state = useSyncExternalStore(chat.subscribe, chat.snapshot);
  useEffect(() => chat.load(), [chat]);
  return { state, chat };
}
