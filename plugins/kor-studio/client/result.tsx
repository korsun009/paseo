import { useRpc, useWorkspaceLayout } from "@getpaseo/plugin/client";
import { copyText, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState, useCallback } from "react";
import { Image, Pressable, Text, View } from "react-native";
import { detailRpc, previewRpc, cancelRpc, type Job } from "../shared/studio.js";
import { statuses, titles, draftFor, errorText, isRelative, type Draft } from "./model.js";
import { Action, type Styles } from "./ui.js";

export function HistoryRow({
  job,
  s,
  select,
  active,
}: {
  job: Job;
  s: Styles;
  select: (id: string) => void;
  active: boolean;
}) {
  const open = useCallback(() => select(job.id), [select, job.id]);
  const style = useMemo(
    () => [s.section, active ? { borderColor: s.colors.accent } : null],
    [s, active],
  );
  return (
    <Pressable onPress={open} accessibilityRole="button" style={style}>
      <Text style={s.label}>
        {titles[job.operation]} · {statuses[job.status]}
      </Text>
      <Text style={s.copy} numberOfLines={2}>
        {job.prompt || job.inputPath}
      </Text>
      <Text style={s.muted}>
        {job.source} · {new Date(job.createdAt).toLocaleString("ru-RU")}
      </Text>
    </Pressable>
  );
}

export function Result({
  s,
  job,
  workspaceId,
  locked,
  compose,
  refresh,
}: {
  s: Styles;
  job: Job;
  workspaceId: string;
  locked: boolean;
  compose: (draft: Draft) => void;
  refresh: () => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const toast = useToast();
  const cancel = useRpc(cancelRpc);
  const detail = useRpc(detailRpc);
  const stop = useCallback(async () => {
    if (!confirm) {
      setConfirm(true);
      return;
    }
    setCancelling(true);
    try {
      await cancel({ id: job.id, session: job.session, project: job.project });
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setCancelling(false);
      setConfirm(false);
    }
  }, [job, confirm, cancel, toast, refresh]);
  const retry = useCallback(() => compose(draftFor(job.operation, job)), [compose, job]);
  const copy = useCallback(async () => {
    try {
      const full = await detail({ id: job.id, project: job.project, session: job.session });
      await copyText(full.text ?? "");
      toast.show("Результат скопирован");
    } catch {
      toast.error("Буфер обмена недоступен");
    }
  }, [job, detail, toast]);
  return (
    <View style={s.section}>
      <Text style={s.label}>
        {titles[job.operation]} · {statuses[job.status]}{" "}
        {job.progress !== undefined ? Math.round(job.progress) + "%" : ""}
      </Text>
      <Text style={s.muted} selectable>
        {job.source} · {job.model}
      </Text>
      {job.prompt ? (
        <Text style={s.copy} selectable>
          {job.prompt}
        </Text>
      ) : null}
      {job.inputPath ? (
        <Text style={s.muted} selectable>
          Исходник · {job.inputPath}
        </Text>
      ) : null}
      {job.error ? (
        <Text style={s.warning} selectable>
          {job.error}
        </Text>
      ) : null}
      {job.text ? (
        <>
          <Text style={s.copy} selectable numberOfLines={12}>
            {job.text.slice(0, 2000)}
          </Text>
          {job.files.some((path) => path.endsWith(".txt")) ? (
            <Text style={s.muted}>Полный ответ сохранён в файле ниже.</Text>
          ) : (
            <Action s={s} title="Скопировать ответ целиком" icon="Copy" onPress={copy} />
          )}
        </>
      ) : null}
      {job.files.map((file, index) => (
        <Output
          key={file}
          index={index}
          s={s}
          job={job}
          workspaceId={workspaceId}
          compose={compose}
          locked={locked}
        />
      ))}
      {job.status === "running" ? (
        <>
          {confirm ? (
            <Text style={s.warning}>
              После отмены поставщик может продолжить работу и списать средства.
            </Text>
          ) : null}
          <Action
            s={s}
            title={confirm ? "Подтвердить отмену" : "Отменить задание"}
            onPress={stop}
            disabled={cancelling}
          />
        </>
      ) : (
        <Action
          s={s}
          title="Повторить с изменениями"
          icon="RotateCcw"
          onPress={retry}
          disabled={locked}
        />
      )}
    </View>
  );
}
const previewStyle = { width: "100%" as const, aspectRatio: 1, borderRadius: 10 };
function Output({
  s,
  job,
  index,
  workspaceId,
  compose,
  locked,
}: {
  s: Styles;
  job: Job;
  index: number;
  workspaceId: string;
  compose: (draft: Draft) => void;
  locked: boolean;
}) {
  const file = job.files[index];
  const image = /\.(png|jpe?g|gif|webp)$/i.test(file);
  const layout = useWorkspaceLayout(workspaceId);
  const read = useRpc(previewRpc);
  const toast = useToast();
  const preview = useQuery({
    queryKey: ["kor-studio", "preview", job.project, job.id, index],
    queryFn: () => read({ id: job.id, index, project: job.project, session: job.session }),
    enabled: image,
    staleTime: Infinity,
    gcTime: 30000,
    retry: false,
  });
  const source = useMemo(() => ({ uri: preview.data?.dataUrl }), [preview.data]);
  const open = useCallback(() => {
    try {
      layout.open({ panelId: "paseo/file", params: { path: file } });
    } catch (e) {
      toast.error(errorText(e));
    }
  }, [file, layout, toast]);
  const edit = useCallback(
    () => compose({ ...draftFor("image-edit"), inputPath: file }),
    [file, compose],
  );
  const copy = useCallback(async () => {
    try {
      await copyText(file);
      toast.show("Путь скопирован для чата");
    } catch {
      toast.error("Буфер обмена недоступен");
    }
  }, [file, toast]);
  return (
    <View style={s.rule}>
      {preview.data ? (
        <Image
          source={source}
          resizeMode="contain"
          style={previewStyle}
          accessibilityLabel={file}
        />
      ) : null}
      {preview.error ? (
        <Text style={s.muted}>Предпросмотр недоступен. Открой файл в проекте.</Text>
      ) : null}
      <Text style={s.muted} selectable>
        {file}
      </Text>
      <View style={s.row}>
        <Action
          s={s}
          title="Открыть файл"
          icon="File"
          onPress={open}
          disabled={!isRelative(file)}
        />
        {image ? (
          <Action
            s={s}
            title="Редактировать"
            icon="Pencil"
            primary
            onPress={edit}
            disabled={locked}
          />
        ) : null}
        <Action s={s} title="Путь для чата" icon="Copy" onPress={copy} />
      </View>
    </View>
  );
}
