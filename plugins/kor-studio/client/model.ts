import type { Job, Model, Input, Operation } from "../shared/studio.js";

export const titles: Record<Operation, string> = {
  image: "Изображение",
  "image-edit": "Правка изображения",
  video: "Видео",
  music: "Музыка",
  "3d": "3D",
  speech: "Синтез речи",
  transcription: "Расшифровка",
  embedding: "Эмбеддинги",
  rerank: "Ранжирование",
  decision: "Выбор решения",
  vision: "Анализ изображения",
  ocr: "Распознавание текста",
  search: "Поиск",
};
export const statuses: Record<Job["status"], string> = {
  running: "В работе",
  completed: "Готово",
  failed: "Ошибка",
  cancelled: "Отменено",
  interrupted: "Прервано",
};
export function routeKey(model: Pick<Model, "model" | "connectionId" | "route" | "operation">) {
  return JSON.stringify([model.connectionId, model.route, model.operation, model.model]);
}
export function draftFor(operation: Operation, job?: Job) {
  return {
    operation,
    prompt: job?.prompt ?? "",
    inputPath: job?.inputPath ?? "",
    size: job?.size ?? "",
    voice: job?.voice ?? "",
    items: job?.items?.join("\n") ?? "",
    variants: 1,
    modelKey: job ? routeKey(job) : "",
    query: job?.model ?? "",
  };
}
export type Draft = ReturnType<typeof draftFor>;
export const needsFile = (op: Operation) =>
  ["image-edit", "vision", "ocr", "transcription"].includes(op);
export const isImage = (op: Operation) => op === "image" || op === "image-edit";
export function isRelative(path: string) {
  return Boolean(path) && !/^([a-z]:|[\\/])/i.test(path) && !path.split(/[\\/]/).includes("..");
}
export function buildInputs(
  project: string,
  session: string,
  draft: Draft,
  model: Model,
  requestId: string,
): Input[] {
  if (!project || !session.trim() || session.length > 100)
    throw new Error("Укажи название сессии до 100 символов.");
  if (routeKey(model) !== draft.modelKey || model.operation !== draft.operation)
    throw new Error("Выбери модель и источник.");
  const { operation } = draft;
  const prompt = draft.prompt.trim();
  const inputPath = draft.inputPath.trim();
  const items = draft.items
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (needsFile(operation) && !isRelative(inputPath))
    throw new Error("Укажи путь к файлу внутри проекта.");
  if (!prompt && operation !== "transcription" && operation !== "ocr")
    throw new Error("Заполни запрос.");
  validateParameters(draft, items);
  const count = isImage(operation) ? draft.variants : 1;
  if (!Number.isInteger(count) || count < 1 || count > 4)
    throw new Error("Можно сделать от 1 до 4 вариантов.");
  return Array.from({ length: count }, (_, index) => ({
    project,
    session: session.trim(),
    operation,
    prompt,
    connectionId: model.connectionId,
    model: model.model,
    route: model.route,
    ...(needsFile(operation) ? { inputPath } : {}),
    ...(operation === "speech" && draft.voice.trim() ? { voice: draft.voice.trim() } : {}),
    ...(isImage(operation) && draft.size.trim() ? { size: draft.size.trim() } : {}),
    ...(operation === "rerank" || operation === "decision" ? { items } : {}),
    requestId: requestId + "-" + (index + 1),
  }));
}
export function newRequestId() {
  return [
    Date.now().toString(36),
    Math.random().toString(36).slice(2),
    Math.random().toString(36).slice(2),
  ].join("-");
}
export function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Нет ответа от хоста.";
}

function validateParameters(draft: Draft, items: string[]) {
  if (draft.prompt.length > 32000) throw new Error("Сократи запрос до 32 000 символов.");
  if (draft.operation === "speech" && !draft.voice.trim()) throw new Error("Укажи голос синтеза.");
  if (draft.operation !== "rerank" && draft.operation !== "decision") return;
  if (items.length > 32 || items.some((item) => item.length > 4096))
    throw new Error("Допустимо до 32 строк по 4096 символов.");
  if (draft.operation === "rerank" && !items.length)
    throw new Error("Добавь документы для ранжирования.");
  if (draft.operation === "decision" && (items.length < 2 || new Set(items).size !== items.length))
    throw new Error("Добавь минимум два разных варианта без повторов.");
}
