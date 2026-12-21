import {
  useRpc,
  useTabState,
  useWorkspace,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { Icon, SettingsCard, SettingsSelect, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, useCallback, useRef } from "react";
import { Text, View, type LayoutChangeEvent } from "react-native";
import { z } from "zod";
import { historyRpc, type Job } from "../shared/studio.js";
import { draftFor, errorText, type Draft } from "./model.js";
import { Action, Field, studioStyles } from "./ui.js";
import { Composer } from "./composer.js";
import { Result, HistoryRow } from "./result.js";

const sessionSchema = z.string().trim().min(1).max(100);

export function StudioPanel(props: PluginWorkspacePanelProps) {
  const workspace = useWorkspace(props.workspaceId, (w) => ({
    project: w.directory,
    name: w.projectDisplayName ?? w.name,
  }));
  const s = useMemo(() => studioStyles(props.theme), [props.theme]);
  if (!workspace?.project) return <Text style={s.muted}>Открой рабочую папку проекта.</Text>;
  return (
    <Studio key={workspace.project} {...props} project={workspace.project} name={workspace.name} />
  );
}

function Studio({
  project,
  name,
  tab,
  theme,
  workspaceId,
  host,
  layout,
}: PluginWorkspacePanelProps & { project: string; name: string }) {
  const s = useMemo(() => studioStyles(theme), [theme]);
  const [session, setSession] = useTabState(tab, sessionSchema, "Основная");
  const [newSession, setNewSession] = useState("");
  const [locked, setLocked] = useState(false);
  const [focus, setFocus] = useState("");
  const [form, setForm] = useState({ key: 0, draft: draftFor("image") });
  const [wide, setWide] = useState(false);
  const scroll = useRef<import("react-native").ScrollView>(null);
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => setWide(!layout.compact && e.nativeEvent.layout.width >= 790),
    [layout.compact],
  );
  const columns = useMemo(
    () => ({ flexDirection: wide ? ("row" as const) : ("column" as const), gap: 16 }),
    [wide],
  );
  const list = useRpc(historyRpc);
  const history = useQuery({
    queryKey: ["kor-studio", "history", host.id, project],
    queryFn: () => list({ project }),
    retry: false,
    refetchInterval: (state) =>
      state.state.data?.some((item) => item.status === "running") ? 4000 : false,
  });
  const jobs = useMemo(
    () =>
      (history.data ?? [])
        .filter((job) => job.session === session)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [history.data, session],
  );
  const sessions = useMemo(
    () =>
      [...new Set([session, ...(history.data ?? []).map((job) => job.session)])].map((value) => ({
        value,
        label: value,
      })),
    [session, history.data],
  );
  const selected = jobs.find((job) => job.id === focus) ?? jobs[0];
  const refresh = useCallback(() => {
    void history.refetch();
  }, [history]);
  const onJob = useCallback(
    (job: Job) => {
      setFocus(job.id);
      refresh();
    },
    [refresh],
  );
  const compose = useCallback((draft: Draft) => {
    setForm((previous) => ({ key: previous.key + 1, draft }));
    scroll.current?.scrollTo({ y: 0, animated: true });
  }, []);
  const changeSession = useCallback(
    (value: string) => {
      if (!locked && value.trim() && value.trim() !== session) {
        setSession(value.trim());
        setFocus("");
        setNewSession("");
        compose(draftFor("image"));
      }
    },
    [locked, setSession, session, compose],
  );
  const create = useCallback(() => changeSession(newSession), [changeSession, newSession]);
  return (
    <ScrollView
      ref={scroll}
      onLayout={onLayout}
      style={s.root}
      contentContainerStyle={s.body}
      keyboardShouldPersistTaps="handled"
      testID="kor-studio"
    >
      <View style={s.row}>
        <Icon name="Aperture" size={25} color={s.colors.accent} />
        <Text style={s.title}>Нейростудия</Text>
        <Text style={s.muted}>{name}</Text>
      </View>
      <Text style={s.muted} selectable>
        {project}
      </Text>
      <SettingsCard>
        <SettingsSelect
          label="Сессия"
          value={session}
          options={sessions}
          onValueChange={changeSession}
          disabled={locked}
        />
      </SettingsCard>
      {!locked ? (
        <View style={s.row}>
          <View style={s.column}>
            <Field
              s={s}
              title="Новая сессия"
              placeholder="Например, обложки"
              value={newSession}
              onChange={setNewSession}
            />
          </View>
          <Action
            s={s}
            title="Создать"
            icon="Plus"
            onPress={create}
            disabled={
              !newSession.trim() ||
              newSession.trim().length > 100 ||
              sessions.some((x) => x.value === newSession.trim())
            }
          />
        </View>
      ) : null}
      <View style={columns}>
        <View style={wide ? s.column : s.gap}>
          <Composer
            key={form.key}
            s={s}
            host={host.id}
            project={project}
            session={session}
            initial={form.draft}
            onJob={onJob}
            onLock={setLocked}
          />
        </View>
        <View style={wide ? s.column : s.gap}>
          <View style={s.row}>
            <Text style={s.title}>Результаты · {jobs.length}</Text>
            <Action
              s={s}
              title="Обновить"
              icon="RefreshCw"
              onPress={refresh}
              disabled={history.isFetching}
            />
          </View>
          {history.error ? <Text style={s.danger}>{errorText(history.error)}</Text> : null}
          {history.isFetching && !history.data ? <Text style={s.muted}>Читаю историю…</Text> : null}
          {selected ? (
            <Result
              key={selected.id}
              s={s}
              workspaceId={workspaceId}
              job={selected}
              locked={locked}
              compose={compose}
              refresh={refresh}
            />
          ) : null}
          {!selected && history.data ? (
            <View style={s.section}>
              <Icon name="Layers" size={36} color={s.colors.foregroundMuted} />
              <Text style={s.label}>В этой сессии пока нет работ</Text>
              <Text style={s.muted}>
                Выбери задачу и модель. После первого запуска здесь появятся варианты и история
                правок.
              </Text>
            </View>
          ) : null}
          {jobs.length ? <Text style={s.label}>История сессии</Text> : null}
          {jobs.map((job) => (
            <HistoryRow
              key={job.id}
              job={job}
              s={s}
              active={selected?.id === job.id}
              select={setFocus}
            />
          ))}
        </View>
      </View>
    </ScrollView>
  );
}
