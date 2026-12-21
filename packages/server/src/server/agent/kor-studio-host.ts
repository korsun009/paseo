import type { StudioInput, StudioModel, StudioJob } from "@getpaseo/client";
import { createHash, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  realpath,
  readdir,
  rename,
  writeFile,
  open,
  lstat,
} from "node:fs/promises";
import { extname, isAbsolute, join, relative, resolve, basename } from "node:path";
import { z } from "zod";
import { runStudioTransport, StudioTransportError } from "./kor-studio-transport.js";

interface Source {
  id: string;
  studio?: StudioModel[];
  apiKey: string;
  baseUrl: string;
  kind: string;
  api: string;
}
interface RecordData {
  job: StudioJob;
  remoteId?: string;
  signature: string;
  fingerprint: string;
}
const label = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[^\p{Cc}]+$/u);
const operation = z.enum([
  "image",
  "image-edit",
  "video",
  "music",
  "3d",
  "speech",
  "transcription",
  "embedding",
  "rerank",
  "decision",
  "vision",
  "ocr",
  "search",
]);
const scope = z.object({ project: label.max(2048), session: label.max(100) });
const startSchema = scope.extend({
  model: label,
  connectionId: label,
  operation,
  route: label,
  requestId: z.string().regex(/^[a-zA-Z0-9-]{1,128}$/),
  prompt: z.string().max(32000),
  voice: label.optional(),
  size: label.optional(),
  items: z.array(z.string().max(4096)).max(32).optional(),
  inputPath: label.max(2048).optional(),
});
const filter = z.object({
  operation: operation.optional(),
  connectionId: label.optional(),
  query: z.string().max(512).optional(),
  offset: z.number().int().nonnegative().optional(),
});
const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const fingerprint = (s: Source) => digest([s.id, s.kind, s.api, s.baseUrl, s.apiKey]);
const now = () => new Date().toISOString();
const formats: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  aac: "audio/aac",
  mp4: "video/mp4",
  webm: "video/webm",
  glb: "model/gltf-binary",
  gltf: "model/gltf+json",
  obj: "model/obj",
  stl: "model/stl",
  zip: "application/zip",
  json: "application/json",
  txt: "text/plain",
};
class StudioError extends Error {}
function check(value: unknown, message: string): asserts value {
  if (!value) throw new StudioError(message);
}
function allowed(roots: string[], project: string) {
  return isAbsolute(project) && roots.some((r) => relative(resolve(r), resolve(project)) === "");
}
async function media(project: string, path: string, preview = false) {
  const pieces = path.split(/[\\/]/);
  check(
    !isAbsolute(path) &&
      !path.includes(":") &&
      pieces.every((v) => v && !v.startsWith(".") && !/[. ]$/.test(v)),
    "Нужен относительный путь к файлу проекта.",
  );
  let file = await realpath(project);
  for (const part of pieces) {
    file = join(file, part);
    check(!(await lstat(file)).isSymbolicLink(), "Ссылки на файлы недоступны.");
  }
  const ext = extname(file).toLowerCase().slice(1);
  const mime = Object.hasOwn(formats, ext) ? formats[ext] : undefined;
  check(
    mime && /^(image|audio|video)\//.test(mime) && (!preview || mime.startsWith("image/")),
    "Формат файла не поддерживается.",
  );
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    check(
      stat.isFile() && stat.nlink === 1 && stat.size <= (preview ? 2 : 24) * 1024 * 1024,
      "Недоступный или слишком большой файл.",
    );
    return { bytes: await handle.readFile(), name: basename(file), mime };
  } finally {
    await handle.close();
  }
}
async function saveFiles(job: StudioJob, files: { bytes: Buffer; mime: string }[]) {
  if (!files.length) return [];
  check(
    files.length <= 12 && files.reduce((sum, f) => sum + f.bytes.length, 0) <= 128 * 1024 * 1024,
    "Слишком большой результат.",
  );
  const root = await realpath(job.project);
  const folder = "Paseo-Studio-" + job.createdAt.slice(0, 10) + "-" + randomUUID().slice(0, 8);
  await mkdir(join(root, folder), { mode: 0o700 });
  const paths: string[] = [];
  for (const file of files) {
    const ext =
      Object.entries(formats).find(([, mime]) => mime === file.mime.split(";")[0])?.[0] ?? "bin";
    const name = folder + "/result-" + (paths.length + 1) + "." + ext;
    await writeFile(join(root, name), file.bytes, { mode: 0o600, flag: "wx" });
    paths.push(name);
  }
  return paths;
}
function findModel(sources: Source[], input: StudioInput) {
  const source = sources.find((s) => s.id === input.connectionId);
  const model = source?.studio?.find(
    (m) => m.model === input.model && m.operation === input.operation && m.route === input.route,
  );
  check(source && model?.verified, "Модель или операция недоступна. Обнови каталог.");
  return { source, model };
}
function models(sources: Source[], input: unknown) {
  const f = filter.parse(input);
  const terms = f.query?.trim().toLowerCase().split(/\s+/) ?? [];
  const list = sources
    .flatMap((s) => s.studio ?? [])
    .filter((m) => {
      if (f.operation && m.operation !== f.operation) return false;
      if (f.connectionId && m.connectionId !== f.connectionId) return false;
      const text = [m.source, m.model, m.name].join(" ").toLowerCase();
      return terms.every((q) => text.includes(q));
    });
  const offset = f.offset ?? 0;
  return { models: list.slice(offset, offset + 100), total: list.length };
}

export class StudioHost {
  private readonly active = new Map<string, AbortController>();
  private readonly records = new Map<string, Map<string, RecordData>>();
  private tail: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly home: string,
    private readonly sources: () => Source[],
    private readonly run: typeof runStudioTransport = runStudioTransport,
  ) {}
  private valid(data: RecordData) {
    try {
      const { source } = findModel(this.sources(), data.job);
      return fingerprint(source) === data.fingerprint ? source : undefined;
    } catch {
      return undefined;
    }
  }
  async sourcesChanged() {
    await this.queue(async () => {
      for (const [owner, records] of this.records) {
        for (const data of records.values()) {
          if (data.job.status !== "running" || this.valid(data)) continue;
          this.active.get(data.job.id)?.abort();
          data.job.status = "interrupted";
          data.job.error = "Подключение изменено. Опрос остановлен локально.";
          await this.save(owner, data);
        }
      }
    });
  }
  private queue<T>(task: () => Promise<T>) {
    const result = this.tail.then(task, task);
    this.tail = result;
    return result;
  }
  async call(owner: string, roots: string[], method: string, input: unknown) {
    try {
      if (method === "models") return models(this.sources(), input);
      return await this.queue(() => this.dispatch(digest(owner), roots, method, input));
    } catch (e) {
      return {
        studioError:
          e instanceof StudioError
            ? e.message
            : "Не удалось выполнить операцию студии. Проверь проект и параметры.",
      };
    }
  }
  private folder(owner: string) {
    return join(this.home, "studio", owner);
  }
  private async save(owner: string, data: RecordData) {
    data.job.updatedAt = now();
    const file = join(this.folder(owner), data.job.id + ".json");
    const tmp = file + "." + randomUUID();
    await writeFile(tmp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    await rename(tmp, file);
  }
  private async load(owner: string) {
    const cached = this.records.get(owner);
    if (cached) return cached;
    const records = new Map<string, RecordData>();
    const dir = this.folder(owner);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    for (const f of await readdir(dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(f)) continue;
      const saved = JSON.parse(await readFile(join(dir, f), "utf8")) as RecordData;
      if (saved.job.id + ".json" !== f) throw new StudioError("Повреждена запись студии.");
      records.set(saved.job.id, saved);
    }
    this.records.set(owner, records);
    return records;
  }
  private async dispatch(owner: string, roots: string[], method: string, input: unknown) {
    const records = await this.load(owner);
    if (method === "start") return this.start(owner, roots, records, startSchema.parse(input));
    if (method === "jobs") {
      const f = scope.partial().parse(input);
      const rows = Array.from(records.values())
        .filter(
          ({ job }) =>
            allowed(roots, job.project) &&
            (!f.project || f.project === job.project) &&
            (!f.session || f.session === job.session),
        )
        .sort((a, b) => b.job.createdAt.localeCompare(a.job.createdAt))
        .slice(0, 100);
      for (const row of rows) await this.resume(owner, row);
      return rows.map(({ job }) => Object.assign({}, job, { text: job.text?.slice(0, 1000) }));
    }
    const { id } = z.object({ id: label }).parse(input);
    const record = records.get(id);
    check(record && allowed(roots, record.job.project), "Задание недоступно.");
    const job = record.job;
    if (method === "preview") {
      const { index } = z.object({ index: z.number().int().nonnegative() }).parse(input);
      check(job.files[index], "Файл не найден.");
      const file = await media(job.project, job.files[index], true);
      return { dataUrl: "data:" + file.mime + ";base64," + file.bytes.toString("base64") };
    }
    if (method === "cancel") {
      if (job.status === "running") {
        this.active.get(id)?.abort();
        job.status = "cancelled";
        job.error = "Остановлено локально. Поставщик может продолжать обработку.";
        await this.save(owner, record);
      }
    } else if (method === "get") await this.resume(owner, record);
    else throw new StudioError("Неизвестная операция.");
    return { ...job };
  }
  private async start(
    owner: string,
    roots: string[],
    records: Map<string, RecordData>,
    input: StudioInput,
  ) {
    check(allowed(roots, input.project), "Выбери рабочую папку Paseo.");
    const id = digest([owner, input.requestId]);
    const prior = records.get(id);
    if (prior) {
      check(prior.signature === digest(input), "Этот ID уже использован для другого запроса.");
      await this.resume(owner, prior);
      return { ...prior.job };
    }
    check(this.active.size < 6, "Дождись завершения других заданий.");
    const { model, source } = findModel(this.sources(), input);
    const file = input.inputPath ? await media(input.project, input.inputPath) : undefined;
    const job: StudioJob = {
      ...input,
      source: model.source,
      id,
      files: [],
      status: "running",
      createdAt: now(),
      updatedAt: now(),
    };
    const data = { job, signature: digest(input), fingerprint: fingerprint(source) };
    await this.save(owner, data);
    records.set(id, data);
    if (this.valid(data)) this.launch(owner, data, source, file);
    else await this.resume(owner, data);
    return { ...job };
  }
  private async resume(owner: string, data: RecordData) {
    const job = data.job;
    if (job.status !== "running" || this.active.has(job.id)) return;
    if (data.remoteId) {
      const source = this.valid(data);
      if (source) {
        if (this.active.size < 6) this.launch(owner, data, source);
        return;
      }
    }
    job.status = "interrupted";
    job.error = "Нет подтверждённого маршрута для продолжения. Повторный запрос не отправлен.";
    await this.save(owner, data);
  }
  private launch(
    owner: string,
    data: RecordData,
    source: Source,
    file?: Awaited<ReturnType<typeof media>>,
  ) {
    const controller = new AbortController();
    const { job } = data;
    const { signal } = controller;
    this.active.set(job.id, controller);
    const execute = async () => {
      try {
        const result = await this.run({
          connection: {
            apiKey: source.apiKey,
            baseUrl: source.baseUrl,
            api: source.api,
            kind: source.kind,
          },
          input: { ...job },
          file,
          signal,
          remoteId: data.remoteId,
          onRemote: async (id) => {
            if (!signal.aborted) {
              data.remoteId = id;
              await this.queue(() => this.save(owner, data));
            }
          },
          onProgress: (value) => {
            if (!signal.aborted && Number.isFinite(value))
              job.progress = Math.min(100, Math.max(0, value));
          },
        });
        if (signal.aborted) return;
        await this.queue(async () => {
          if (signal.aborted) return;
          const files = result.files ?? [];
          const text = result.text;
          if (text && text.includes(source.apiKey))
            throw new StudioError("Небезопасный ответ источника.");
          if (text && text.length > 16000)
            files.push({ mime: "text/plain", bytes: Buffer.from(text) });
          job.files = await saveFiles(job, files);
          job.text = text?.slice(0, 16000);
          job.status = "completed";
          job.progress = 100;
          await this.save(owner, data);
        });
      } catch (error) {
        if (signal.aborted) return;
        await this.queue(async () => {
          if (signal.aborted) return;
          job.status = "failed";
          job.error =
            error instanceof StudioTransportError || error instanceof StudioError
              ? error.message
              : "Не удалось получить результат.";
          await this.save(owner, data);
        });
      } finally {
        this.active.delete(job.id);
      }
    };
    void execute().catch(() => {
      job.status = "interrupted";
      job.error = "Не удалось сохранить состояние.";
    });
  }
}
