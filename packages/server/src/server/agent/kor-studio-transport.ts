import { setTimeout as delay } from "node:timers/promises";
import type { StudioInput, StudioOperation } from "@getpaseo/client";

interface FileData {
  bytes: Buffer;
  mime: string;
}
interface Result {
  files?: FileData[];
  text?: string;
}
interface Options {
  connection: { baseUrl: string; apiKey: string; kind: string; api: string };
  input: StudioInput;
  file?: FileData & { name: string };
  signal: AbortSignal;
  remoteId?: string;
  onRemote: (id: string) => Promise<void>;
  onProgress: (progress: number) => void;
  request?: typeof fetch;
}
type Fields = Record<string, unknown>;
export class StudioTransportError extends Error {}
function fail(message: string): never {
  throw new StudioTransportError(message);
}
const invalid = "Поставщик не вернул ожидаемый результат.";
const unsupported = "Операция недоступна на выбранном маршруте.";
const tooLarge = "Превышен размер данных студии.";
const MiB = 1024 * 1024;
const maxOutput = 96 * MiB;
const routes: Record<StudioOperation, string[]> = {
  image: ["images/generations"],
  "image-edit": ["images/edits"],
  video: ["videos"],
  "3d": ["3d/generations"],
  music: ["music"],
  speech: ["audio/speech"],
  transcription: ["audio/transcriptions"],
  embedding: ["embeddings"],
  rerank: ["rerank"],
  decision: ["decisions", "chat/completions", "responses", "messages"],
  vision: ["chat/completions", "responses", "messages"],
  ocr: ["ocr"],
  search: [],
};

function validateUrl(connection: Options["connection"]) {
  const url = new URL(connection.baseUrl);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    fail(unsupported);
}

function validate({ connection, input, file }: Options) {
  validateUrl(connection);
  if (
    connection.kind === "omniroute" &&
    input.model.startsWith("polza/") &&
    ["video", "3d"].includes(input.operation)
  )
    fail("Загрузка медиа Polza по внешним ссылкам недоступна.");
  if (!Object.hasOwn(routes, input.operation) || !routes[input.operation].includes(input.route))
    fail(unsupported);
  if (!["openai", "anthropic", "omniroute"].includes(connection.kind)) fail(unsupported);
  if (connection.kind === "anthropic" && input.route !== "messages") fail(unsupported);
  if (connection.kind === "openai" && input.route === "messages") fail(unsupported);
  if (file && (!file.bytes.length || file.bytes.length > 32 * MiB)) fail(tooLarge);
  if (
    !input.model.trim() ||
    input.prompt.length > 500000 ||
    JSON.stringify(input.items ?? []).length > 2 * MiB
  )
    fail(tooLarge);
}

function requireFile(file: Options["file"], pattern: RegExp) {
  if (!file || !pattern.test(file.mime)) fail("Требуется исходный файл подходящего формата.");
  return file;
}
const imageType = /^image\/(?:png|webp|jpeg|gif)$/;
function multipart(opts: Options) {
  const { model, prompt, operation, size } = opts.input;
  const edit = operation === "image-edit";
  const file = requireFile(opts.file, edit ? imageType : /^(?:audio|video)\/[a-z0-9.+-]+$/);
  const form = new FormData();
  form.set("model", model);
  if (prompt) form.set("prompt", prompt);
  if (edit && size) form.set("size", size);
  if (edit && opts.connection.kind === "omniroute") form.set("response_format", "b64_json");
  const extension = /\.[a-z0-9]{1,8}$/i.exec(file.name)?.[0] ?? "";
  form.set(
    edit ? "image" : "file",
    new Blob([new Uint8Array(file.bytes)], { type: file.mime }),
    "input" + extension,
  );
  return form;
}

function choices(input: StudioInput) {
  const values = input.items?.map((v) => v.trim()) ?? [];
  if (
    values.length < 2 ||
    values.length > 255 ||
    values.includes("") ||
    new Set(values).size !== values.length
  )
    fail("Укажи от 2 до 255 разных вариантов решения.");
  return values;
}

function languageBody(opts: Options) {
  const { model, prompt, route, operation } = opts.input;
  const decide = operation === "decision";
  const schema = decide
    ? {
        type: "object",
        properties: { choice: { type: "string", enum: choices(opts.input) } },
        additionalProperties: false,
        required: ["choice"],
      }
    : undefined;
  const format = { type: "json_schema", name: "choice", strict: true, schema };
  const file = decide ? undefined : requireFile(opts.file, imageType);
  const data = file?.bytes.toString("base64");
  const url = "data:" + file?.mime + ";base64," + data;
  if (route === "responses") {
    const content = file
      ? [
          { type: "input_text", text: prompt },
          { type: "input_image", image_url: url },
        ]
      : prompt;
    return { model, input: [{ role: "user", content }], ...(decide ? { text: { format } } : {}) };
  }
  if (route === "messages") {
    const content = file
      ? [
          { type: "image", source: { type: "base64", media_type: file.mime, data } },
          { type: "text", text: prompt },
        ]
      : prompt;
    return {
      model,
      max_tokens: 4096,
      messages: [{ role: "user", content }],
      ...(decide ? { output_config: { format: { type: "json_schema", schema } } } : {}),
    };
  }
  const content = file
    ? [
        { type: "text", text: prompt },
        { type: "image_url", image_url: { url } },
      ]
    : prompt;
  return {
    model,
    messages: [{ role: "user", content }],
    ...(decide
      ? {
          response_format: {
            type: "json_schema",
            json_schema: { name: "choice", strict: true, schema },
          },
        }
      : {}),
  };
}

function imageBody({ input: { model, prompt, size }, connection }: Options) {
  return {
    model,
    prompt,
    ...(size ? { size } : {}),
    ...(connection.kind === "omniroute" || model.startsWith("dall-e-")
      ? { response_format: "b64_json" }
      : {}),
  };
}

function payload(opts: Options) {
  const { input } = opts;
  const { model, operation, prompt, voice, items } = input;
  switch (operation) {
    case "image":
      return imageBody(opts);
    case "music":
      return model.startsWith("elevenlabs/")
        ? { model_id: model.slice(11), prompt }
        : { model, prompt };
    case "3d":
    case "video":
      return { model, prompt };
    case "speech":
      return { model, input: prompt, voice: voice || fail("Выбери голос для синтеза речи.") };
    case "embedding":
      return { model, input: items?.length ? items : prompt };
    case "rerank":
      return {
        model,
        query: prompt,
        documents: items?.length ? items : fail("Нужны документы для ранжирования."),
      };
    case "decision":
      if (input.route === "decisions")
        return {
          model,
          input: prompt,
          questions: [
            {
              type: "choice",
              name: "choice",
              instructions: "Select the best matching choice for the input.",
              choices: choices(input).map((value) => ({ value })),
            },
          ],
        };
      return languageBody(opts);
    case "vision":
      return languageBody(opts);
    case "ocr": {
      const file = requireFile(opts.file, /^(?:image\/(?:png|jpeg|webp)|application\/pdf)$/);
      const key = file.mime === "application/pdf" ? "document_url" : "image_url";
      return {
        model,
        document: {
          type: key,
          [key]: "data:" + file.mime + ";base64," + file.bytes.toString("base64"),
        },
      };
    }
    default:
      return fail(unsupported);
  }
}

async function bounded(response: Response, limit: number) {
  const reader = response.body?.getReader();
  if (!reader) fail(invalid);
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    if (Number(response.headers.get("content-length")) > limit) fail(tooLarge);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) fail(tooLarge);
      chunks.push(value);
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (!total) fail(invalid);
  return Buffer.concat(chunks, total);
}

// A lost submission may already have incurred a charge. Only reads can retry.
async function requestStudio(
  opts: Options,
  url: string,
  headers: Headers,
  body?: FormData | string,
) {
  const { signal } = opts;
  const attempts = body ? 1 : 3;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await (opts.request ?? fetch)(url, {
        method: body ? "POST" : "GET",
        headers,
        body,
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(body ? 900000 : 120000)]),
      });
      if (attempt === attempts || ![502, 503, 504].includes(response.status)) return response;
      void response.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (signal.aborted || attempt === attempts || !(error instanceof TypeError)) throw error;
    }
    await delay(attempt * 2000, undefined, { signal });
  }
  return fail(invalid);
}

async function send(opts: Options, path: string, body?: FormData | string) {
  const { connection, signal } = opts;
  signal.throwIfAborted();
  const headers = new Headers();
  if (connection.kind === "anthropic") {
    headers.set("x-api-key", connection.apiKey);
    headers.set("anthropic-version", "2023-06-01");
  } else headers.set("Authorization", "Bearer " + connection.apiKey);
  if (typeof body === "string") headers.set("Content-Type", "application/json");
  const url = connection.baseUrl.replace(/\/+$/, "") + "/" + path;
  const result = await requestStudio(opts, url, headers, body);
  if (!result.ok) {
    void result.body?.cancel().catch(() => undefined);
    const retry = result.headers.get("retry-after");
    const retryMessage =
      retry && /^\d{1,7}$/.test(retry) ? " Повторить через " + retry + " с." : "";
    fail("Поставщик вернул HTTP " + result.status + "." + retryMessage);
  }
  return result;
}

function row(value: unknown): Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : {};
}
function rows(value: unknown) {
  return Array.isArray(value) ? value.map(row) : [];
}
function decode(bytes: Buffer): Fields {
  try {
    return row(JSON.parse(bytes.toString("utf8")));
  } catch {
    return fail(invalid);
  }
}

function embeddings(data: Fields) {
  const vectors = rows(data.data).map((item) => item.embedding);
  if (
    !vectors.length ||
    !vectors.every((v) => Array.isArray(v) && v.length && v.every(Number.isFinite))
  )
    fail(invalid);
  return JSON.stringify(vectors);
}

function languageResult(data: Fields) {
  const raw = rows(data.choices)[0];
  const parts = [...rows(data.content), ...rows(data.output).flatMap((item) => rows(item.content))];
  return row(raw?.message).content ?? data.output_text ?? parts.map((item) => item.text).join("");
}

function textResult(input: StudioInput, data: Fields) {
  const message = languageResult(data);
  switch (input.operation) {
    case "decision": {
      if (input.route === "decisions")
        return Array.isArray(data.answers) && data.answers.length
          ? JSON.stringify(data.answers)
          : fail(invalid);
      if (typeof message !== "string") fail(invalid);
      const value = decode(Buffer.from(message)).choice;
      if (typeof value !== "string" || !choices(input).includes(value)) fail(invalid);
      return value;
    }
    case "vision":
      return typeof message === "string" && message ? message : fail(invalid);
    case "transcription":
      return data.text ?? row(data.result).text;
    case "embedding": {
      return embeddings(data);
    }
    case "ocr":
      return (
        data.text ??
        rows(data.pages)
          .map((page) => page.markdown ?? page.text)
          .join("\n")
      );
    case "rerank":
      return Array.isArray(data.results) ? JSON.stringify(data.results) : fail(invalid);
    default:
      return fail(invalid);
  }
}

function inlineFiles(data: Fields, music: boolean): FileData[] {
  const content = row(rows(data.choices)[0]?.message);
  const entries = [
    ...rows(data.data),
    ...rows(data.images),
    ...rows(data.output),
    ...rows(data.result),
    row(data.result),
    data,
  ];
  if (music) entries.push({ b64_json: row(content.audio).data, format: row(content.audio).format });
  const files: FileData[] = [];
  let total = 0;
  for (const entry of entries) {
    const url =
      typeof entry.url === "string" && entry.url.startsWith("data:") ? entry.url : undefined;
    const encoded = entry.b64_json ?? url;
    if (typeof encoded !== "string") continue;
    const comma = encoded.startsWith("data:") ? encoded.indexOf(",") : -1;
    const mime =
      comma > 0
        ? encoded.slice(5, comma).split(";")[0]
        : defaultMime(entry, music, data.output_format);
    if (!validMedia(mime, music ? "music" : "image")) fail(invalid);
    const b64 = encoded.slice(comma + 1);
    if (!b64 || /[^a-zA-Z0-9+/=]/.test(b64)) fail(invalid);
    const bytes = Buffer.from(b64, "base64");
    total += bytes.length;
    if (!bytes.length || files.length >= 16 || total > maxOutput) fail(tooLarge);
    files.push({ bytes, mime });
  }
  return files;
}

function defaultMime(entry: Fields, music: boolean, output: unknown) {
  const format = entry.format ?? entry.output_format ?? output;
  if (music) return format === "wav" ? "audio/wav" : "audio/mpeg";
  if (format === "jpeg" || format === "jpg") return "image/jpeg";
  return format === "webp" ? "image/webp" : "image/png";
}

function validMedia(mime: string, op: StudioOperation) {
  if (op === "image" || op === "image-edit") return imageType.test(mime);
  if (op === "3d") return mime === "model/gltf-binary";
  if (op === "video") return /^video\/(mp4|webm|quicktime)$/.test(mime);
  return (
    (op === "music" || op === "speech") &&
    /^audio\/(mpeg|mp3|wav|x-wav|ogg|flac|mp4|aac|opus)$/.test(mime)
  );
}

function safeText(value: unknown, secret: string) {
  if (typeof value !== "string" || !value.trim() || value.length > 4 * MiB) fail(invalid);
  return secret ? value.replaceAll(secret, "[redacted]") : value;
}
function asResult(opts: Options, data: Fields): Result {
  const { input, connection } = opts;
  if (["image", "image-edit", "music"].includes(input.operation)) {
    const files = inlineFiles(data, input.operation === "music");
    if (!files.length) fail("Нет встроенных данных. Загрузка по внешним ссылкам недоступна.");
    return { files };
  }
  return { text: safeText(textResult(input, data), connection.apiKey) };
}

function taskPath(opts: Options, id: string) {
  const omni = opts.connection.kind === "omniroute";
  const allowed = omni ? /^[A-Za-z0-9_-]{40,3000}$/ : /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/;
  if (!allowed.test(id)) fail(invalid);
  if (!omni && opts.input.operation !== "video") fail(unsupported);
  return (omni ? "gateway-jobs/" : "videos/") + id;
}

async function download(opts: Options, path: string) {
  const glb = opts.input.operation === "3d";
  const response = await send(opts, path + "/content" + (glb ? "?asset=glb" : ""));
  const bytes = await bounded(response, maxOutput);
  const mime = contentType(response);
  if (validMedia(mime, opts.input.operation)) return { files: [{ bytes, mime }] };
  if (mime === "application/octet-stream") {
    if (glb && bytes.toString("ascii", 0, 4) === "glTF")
      return { files: [{ bytes, mime: "model/gltf-binary" }] };
    if (!glb && bytes.toString("ascii", 4, 8) === "ftyp")
      return { files: [{ bytes, mime: "video/mp4" }] };
  }
  return fail(invalid);
}

function statusOf(data: Fields) {
  const status = String(data.status ?? data.state ?? "").toLowerCase();
  if (
    data.error ||
    ["failed", "error", "cancelled", "canceled", "expired", "rejected"].includes(status)
  )
    fail("Поставщик не выполнил задание.");
  return status;
}

async function poll(opts: Options, id: string): Promise<Result> {
  const path = taskPath(opts, id);
  for (let attempt = 0; attempt < 720; attempt++) {
    if (attempt) await delay(5000, undefined, { signal: opts.signal });
    const data = decode(await bounded(await send(opts, path), maxOutput));
    const status = statusOf(data);
    if (["completed", "succeeded", "success", "done", "finished"].includes(status)) {
      if (opts.input.operation === "video" || opts.input.operation === "3d") {
        return download(opts, path);
      }
      return asResult(opts, data);
    }
    if (
      ![
        "pending",
        "running",
        "queued",
        "processing",
        "in_progress",
        "created",
        "submitted",
        "starting",
      ].includes(status)
    )
      fail(invalid);
    if (typeof data.progress === "number" && Number.isFinite(data.progress))
      opts.onProgress(Math.max(0, Math.min(99, data.progress)));
  }
  return fail("Опрос остановлен по таймауту. Задание может продолжаться на сервере.");
}

function contentType(response: Response) {
  return (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
}

async function handleJson(opts: Options, data: Fields): Promise<Result> {
  const { input } = opts;
  statusOf(data);
  const asyncJob =
    input.operation === "video" || input.operation === "3d" || data.polling_url !== undefined;
  if (!asyncJob) return asResult(opts, data);
  const id = data.id;
  if (typeof id !== "string") fail(invalid);
  const path = taskPath(opts, id);
  if (data.polling_url !== undefined && data.polling_url !== "/v1/" + path) fail(invalid);
  await opts.onRemote(id);
  return poll(opts, id);
}

async function run(opts: Options): Promise<Result> {
  validate(opts);
  if (opts.remoteId !== undefined) return poll(opts, opts.remoteId);
  const { input } = opts;
  const body =
    input.operation === "image-edit" || input.operation === "transcription"
      ? multipart(opts)
      : JSON.stringify(payload(opts));
  if (typeof body === "string" && Buffer.byteLength(body) > 46 * MiB) fail(tooLarge);
  const response = await send(opts, input.route, body);
  const mime = contentType(response);
  const bytes = await bounded(response, maxOutput);
  if (validMedia(mime, input.operation)) return { files: [{ bytes, mime }] };
  if (mime === "text/plain" && input.operation === "transcription")
    return { text: safeText(bytes.toString("utf8"), opts.connection.apiKey) };
  return handleJson(opts, decode(bytes));
}

export async function runStudioTransport(opts: Options): Promise<Result> {
  try {
    opts.signal.throwIfAborted();
    const result = await run(opts);
    opts.signal.throwIfAborted();
    return result;
  } catch (error) {
    if (opts.signal.aborted) fail("Остановлено локально. Сервер может продолжать обработку.");
    if (error instanceof StudioTransportError) throw error;
    return fail("Не удалось получить ответ поставщика. Запрос не повторялся.");
  }
}
