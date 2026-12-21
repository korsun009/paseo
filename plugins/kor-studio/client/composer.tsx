import { useRpc } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import {
  modelsRpc,
  startRpc,
  operation,
  type Operation,
  type Input,
  type Model,
  type Job,
} from "../shared/studio.js";
import {
  draftFor,
  needsFile,
  isImage,
  titles,
  buildInputs,
  routeKey,
  newRequestId,
  errorText,
  type Draft,
} from "./model.js";
import { Action, Field, type Styles } from "./ui.js";

const operations = operation.options.map((value) => ({ value, label: titles[value] }));
const counts = ["1", "2", "3", "4"].map((value) => ({ value, label: value }));
interface Review {
  model: Model;
  inputs: Input[];
  sent: number;
}
function canStart(model?: { verified: boolean } | null) {
  return model?.verified === true;
}
export function Composer({
  s,
  host,
  project,
  session,
  initial,
  onJob,
  onLock,
}: {
  s: Styles;
  host: string;
  project: string;
  session: string;
  initial: Draft;
  onJob: (job: Job) => void;
  onLock: (locked: boolean) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [review, setReview] = useState<Review | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState(initial.query);
  const list = useRpc(modelsRpc);
  const start = useRpc(startRpc);
  const op = draft.operation;
  useEffect(() => {
    const timer = setTimeout(() => setQuery(draft.query.trim()), 300);
    return () => clearTimeout(timer);
  }, [draft.query]);
  const catalog = useQuery({
    queryKey: ["kor-studio", "models", host, op, query, offset],
    queryFn: () => list({ operation: op, offset, query }),
    retry: false,
    enabled: !review,
  });
  const models = catalog.data?.models;
  const choices = useMemo(
    () => [
      { label: "Выбрать модель", value: "" },
      ...(models ?? []).map((item) => ({
        label: item.source + " · " + item.model,
        value: routeKey(item),
      })),
    ],
    [models],
  );
  const selected = models?.find((item) => routeKey(item) === draft.modelKey);
  const changeOperation = useCallback((value: Operation) => {
    setDraft((previous) => ({ ...draftFor(value), prompt: previous.prompt }));
    setQuery("");
    setOffset(0);
    setError("");
  }, []);
  const update = useCallback((patch: Partial<Draft>) => {
    setDraft((old) => ({ ...old, ...patch }));
    setError("");
  }, []);
  const onQuery = useCallback(
    (value: string) => {
      update({ query: value, modelKey: "" });
      setOffset(0);
    },
    [update],
  );
  const onSelect = useCallback((modelKey: string) => update({ modelKey }), [update]);
  const back = useCallback(() => {
    setOffset(Math.max(offset - 100, 0));
    onSelect("");
  }, [onSelect, offset]);
  const next = useCallback(() => {
    setOffset(offset + 100);
    onSelect("");
  }, [onSelect, offset]);
  const reload = useCallback(() => {
    void catalog.refetch();
  }, [catalog]);
  const prepare = useCallback(() => {
    if (!selected?.verified) return;
    try {
      const inputs = buildInputs(project, session, draft, selected, newRequestId());
      setReview({ model: selected, inputs, sent: 0 });
      setError("");
      onLock(true);
    } catch (e) {
      setError(errorText(e));
    }
  }, [project, session, draft, selected, onLock]);
  const dismiss = useCallback(() => {
    if (lock.current) return;
    setReview(null);
    onLock(false);
    setError("");
  }, [onLock]);
  const submit = useCallback(async () => {
    if (!review || lock.current) return;
    lock.current = true;
    setWaiting(true);
    setError("");
    try {
      for (let i = review.sent; i < review.inputs.length; i++) {
        const job = await start(review.inputs[i]);
        setReview({ ...review, sent: i + 1 });
        onJob(job);
        if (job.status === "failed") {
          setReview(null);
          onLock(false);
          setError(job.error ?? "Ошибка запуска");
          return;
        }
      }
      setReview(null);
      onLock(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      lock.current = false;
      setWaiting(false);
    }
  }, [review, start, onJob, onLock]);
  if (review)
    return (
      <Confirmation
        review={review}
        session={session}
        draft={draft}
        error={error}
        waiting={waiting}
        submit={submit}
        dismiss={dismiss}
        s={s}
      />
    );
  return (
    <View style={s.section}>
      <Text style={s.title}>Новое задание</Text>
      <SettingsCard>
        <SettingsSelect
          label="Задача"
          options={operations}
          value={op}
          onValueChange={changeOperation}
        />
      </SettingsCard>
      <Field
        s={s}
        title="Поиск модели"
        placeholder="Название, ID или источник"
        value={draft.query}
        onChange={onQuery}
        testID="studio-search"
      />
      {catalog.error ? <Text style={s.danger}>{errorText(catalog.error)}</Text> : null}
      {catalog.isFetching ? <Text style={s.muted}>Загружаю каталог…</Text> : null}
      {models?.length ? (
        <SettingsCard>
          <SettingsSelect
            label="Модель"
            options={choices}
            value={selected ? draft.modelKey : ""}
            onValueChange={onSelect}
          />
        </SettingsCard>
      ) : null}
      {models?.length === 0 ? (
        <Text style={s.muted}>
          Нет подходящих маршрутов. Проверь поиск и подключения моделей на хосте.
        </Text>
      ) : null}
      <View style={s.row}>
        {catalog.data ? <Text style={s.muted}>Найдено {catalog.data.total}</Text> : null}
        {offset > 0 ? <Action s={s} title="Назад" onPress={back} /> : null}
        {(catalog.data?.total ?? 0) > offset + 100 ? (
          <Action s={s} title="Далее" onPress={next} />
        ) : null}
        <Action
          s={s}
          title="Обновить"
          icon="RefreshCw"
          onPress={reload}
          disabled={catalog.isFetching}
        />
      </View>
      <RouteSummary s={s} selected={selected} />
      <Parameters s={s} draft={draft} update={update} />
      {error ? <Text style={s.danger}>{error}</Text> : null}
      <Action
        s={s}
        title="Проверить перед запуском"
        icon="ArrowRight"
        primary
        disabled={
          !canStart(selected) ||
          catalog.isFetching ||
          catalog.isError ||
          query !== draft.query.trim()
        }
        onPress={prepare}
        testID="studio-review"
      />
    </View>
  );
}

function Confirmation({
  review,
  session,
  draft,
  error,
  waiting,
  submit,
  dismiss,
  s,
}: {
  review: Review;
  session: string;
  draft: Draft;
  error: string;
  waiting: boolean;
  submit: () => void;
  dismiss: () => void;
  s: Styles;
}) {
  const op = draft.operation;
  const { model, inputs, sent } = review;
  return (
    <View style={s.section}>
      <Text style={s.title}>Подтверди запуск</Text>
      <Text style={s.label}>
        {titles[op]} · {model.source}
      </Text>
      <Text style={s.copy} selectable>
        {model.model} · {model.route}
      </Text>
      <Text style={s.muted}>
        {session} · Запросов {inputs.length} · Передано {sent}
      </Text>
      <Text style={s.copy} numberOfLines={5}>
        {draft.prompt}
      </Text>
      {needsFile(op) ? (
        <Text style={s.warning}>Источник получит файл {draft.inputPath}</Text>
      ) : null}
      <Text style={s.warning}>
        {model.price
          ? "Цена по каталогу · " + model.price
          : "Стоимость неизвестна. Возможна плата за каждый запрос."}
      </Text>
      <Text style={s.muted}>
        {model.verified
          ? "Маршрут указан в каталоге. Включение в подписку не гарантировано."
          : "Этот маршрут пока недоступен. Выбери другую модель.. Поставщик может отклонить запрос или списать средства."}
      </Text>
      {error ? (
        <>
          <Text style={s.danger}>{error}</Text>
          <Text style={s.muted}>Проверь историю. Повтор использует те же номера запросов.</Text>
        </>
      ) : null}
      <View style={s.row}>
        <Action
          s={s}
          primary
          title={error ? "Повторить отправку" : "Подтвердить запуск"}
          icon="Play"
          onPress={submit}
          disabled={waiting}
          testID="studio-confirm"
        />
        <Action s={s} title="Назад" onPress={dismiss} disabled={waiting} />
      </View>
    </View>
  );
}
function Parameters({
  s,
  draft,
  update,
}: {
  s: Styles;
  draft: Draft;
  update: (patch: Partial<Draft>) => void;
}) {
  const op = draft.operation;
  const onPrompt = useCallback((prompt: string) => update({ prompt }), [update]);
  const onFile = useCallback((inputPath: string) => update({ inputPath }), [update]);
  const onItems = useCallback((items: string) => update({ items }), [update]);
  const onVoice = useCallback((voice: string) => update({ voice }), [update]);
  const onSize = useCallback((size: string) => update({ size }), [update]);
  const onCount = useCallback((value: string) => update({ variants: Number(value) }), [update]);
  return (
    <>
      {needsFile(op) ? (
        <Field
          s={s}
          title="Файл в проекте"
          placeholder="media/source.png"
          value={draft.inputPath}
          onChange={onFile}
        />
      ) : null}
      <Field
        s={s}
        title={op === "speech" || op === "embedding" ? "Текст" : "Запрос"}
        placeholder={op === "image" ? "Что изобразить?" : undefined}
        value={draft.prompt}
        lines={4}
        onChange={onPrompt}
        testID="studio-prompt"
      />
      {op === "rerank" || op === "decision" ? (
        <Field
          s={s}
          title={
            op === "decision"
              ? "Варианты решения · по одному на строку"
              : "Документы · по одному на строку"
          }
          lines={4}
          value={draft.items}
          onChange={onItems}
        />
      ) : null}
      {op === "speech" ? (
        <Field s={s} title="Голос" value={draft.voice} onChange={onVoice} />
      ) : null}
      {isImage(op) ? (
        <>
          <Field
            s={s}
            title="Размер"
            placeholder="По умолчанию для модели"
            value={draft.size}
            onChange={onSize}
          />
          <SettingsCard>
            <SettingsSelect
              label="Варианты"
              options={counts}
              value={String(draft.variants)}
              onValueChange={onCount}
            />
          </SettingsCard>
        </>
      ) : null}
    </>
  );
}

function RouteSummary({ s, selected }: { s: Styles; selected?: Model }) {
  if (!selected) return null;
  return (
    <View style={s.gap}>
      <Text style={s.label}>{selected.source}</Text>
      <Text style={s.muted} selectable>
        {selected.model}
      </Text>
      {selected.detail ? <Text style={s.muted}>{selected.detail}</Text> : null}
      {!selected.verified ? <Text style={s.warning}>Маршрут не подтверждён</Text> : null}
    </View>
  );
}
