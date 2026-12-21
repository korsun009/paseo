import { studioCatalog } from "./kor-studio-catalog.js";
import { StudioHost } from "./kor-studio-host.js";
import type { StudioModel } from "@getpaseo/client";
import { fetchConnectionUsage } from "./kor-usage.js";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const name = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[^\p{Cc}]+$/u);
const modelId = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .regex(/^[^\s\p{Cc}]+$/u);
const entrySchema = z
  .object({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    label: name,
    kind: z.enum(["omniroute", "openai", "anthropic"]),
    api: z.enum(["chat", "responses", "messages"]),
    baseUrl: z
      .string()
      .trim()
      .max(2048)
      .url()
      .refine((v) => {
        const u = new URL(v);
        return (
          !u.username &&
          !u.password &&
          !u.search &&
          !u.hash &&
          (u.protocol === "https:" ||
            (u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)))
        );
      })
      .transform((v) => v.replace(/\/+$/, "")),
    apiKey: z
      .string()
      .trim()
      .min(1)
      .max(8192)
      .regex(/^[!-~]+$/)
      .optional(),
    selectedIds: z.array(modelId).max(16384).optional(),
    modelIds: z.array(modelId).max(4096).optional(),
  })
  .refine((v) => (v.kind === "anthropic") === (v.api === "messages"));
const definition = z.object({
  id: modelId,
  name: z.string(),
  contextWindow: z.number().optional(),
  maxTokens: z.number().optional(),
  vision: z.boolean().optional(),
  reasoning: z.boolean().optional(),
});
type Def = z.infer<typeof definition>;
type Entry = z.infer<typeof entrySchema> & {
  apiKey: string;
  studio?: StudioModel[];
  catalog: Def[];
  error?: string;
};
export type KorModel = Def & {
  connectionId: string;
  label: string;
  api: "openai-completions" | "openai-responses" | "anthropic-messages";
  baseUrl: string;
  apiKey: string;
};
const limit = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : undefined;
function convert(row: Record<string, unknown>): Def[] {
  const id = modelId.safeParse(row.id);
  const caps = z.record(z.string(), z.unknown()).safeParse(row.capabilities).data ?? {};
  const category = String(row.type ?? row.model_type ?? "").toLowerCase();
  if (
    !id.success ||
    (Array.isArray(row.output_modalities) &&
      row.output_modalities.length > 0 &&
      !row.output_modalities.includes("text")) ||
    /embed|rerank|speech|audio|image|video|moderation|music|3d|ocr|decision|classif/.test(
      category,
    ) ||
    caps.tool_calling === false ||
    caps.tools === false ||
    row.supports_tool_calling === false
  )
    return [];
  return [
    {
      id: id.data,
      name: name.safeParse(row.display_name ?? row.name).data ?? id.data,
      contextWindow: limit(row.context_length ?? row.context_window),
      maxTokens: limit(row.max_output_tokens),
      vision: typeof caps.vision === "boolean" ? caps.vision : undefined,
      reasoning: typeof caps.reasoning === "boolean" ? caps.reasoning : undefined,
    },
  ];
}
class CatalogFailure extends Error {}
function validateCatalog(data: unknown, key: string) {
  if (key.length >= 8 && JSON.stringify(data).includes(key)) throw new Error();
}
async function discover(entry: Entry, request: typeof fetch) {
  const models = new Map<string, Def>();
  const records: Record<string, unknown>[] = [];
  const url = new URL(entry.baseUrl + "/models");
  const anthropic = entry.api === "messages";
  const headers: Record<string, string> = anthropic
    ? { "x-api-key": entry.apiKey, "anthropic-version": "2023-06-01" }
    : { Authorization: "Bearer " + entry.apiKey };
  const signal = AbortSignal.timeout(15000);
  let remaining = 16 * 1024 * 1024;
  for (let page = 0; page < 50; page++) {
    const res = await request(url.toString(), { headers, signal, redirect: "error" });
    if (!res.ok) throw new CatalogFailure("HTTP " + res.status);
    if (!res.body) throw new Error();
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      remaining -= value.byteLength;
      if (remaining < 0) {
        await reader.cancel();
        throw new Error();
      }
      chunks.push(value);
    }
    const body = z
      .object({
        data: z.array(z.record(z.string(), z.unknown())),
        has_more: z.boolean().optional(),
        last_id: z.string().optional(),
      })
      .parse(JSON.parse(Buffer.concat(chunks).toString()));
    validateCatalog(body.data, entry.apiKey);
    records.push(...body.data);
    for (const row of body.data) {
      if (
        entry.api === "responses" &&
        (row.supports_responses === false ||
          (Array.isArray(row.supported_endpoints) &&
            !row.supported_endpoints.some(
              (value: unknown) => typeof value === "string" && /(^|\/)responses$/.test(value),
            )))
      )
        continue;
      for (const model of convert(row)) models.set(model.id, model);
    }
    if (!body.has_more) {
      entry.studio = studioCatalog(
        { id: entry.id, label: entry.label, kind: entry.kind, api: entry.api },
        records,
      );
      return [...models.values()];
    }
    const cursor = body.last_id ?? body.data.at(-1)?.id;
    const param = anthropic ? "after_id" : "after";
    if (typeof cursor !== "string" || cursor === url.searchParams.get(param)) throw new Error();
    url.searchParams.set(param, cursor);
  }
  throw new Error();
}

// The Windows daemon can run outside Electron. Use the user's DPAPI scope, never argv for data.
async function protect(raw: Buffer, decode = false): Promise<Buffer> {
  if (process.platform !== "win32") return raw;
  return new Promise((resolve, reject) => {
    const ps = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const proc = spawn(
      ps,
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::" +
          (decode ? "Unprotect" : "Protect") +
          "($b,$null,'CurrentUser')))",
      ],
      { windowsHide: true, timeout: 15000, stdio: ["pipe", "pipe", "ignore"] },
    );
    let out = "";
    proc.stdout.on("data", (chunk) => {
      out += chunk;
    });
    proc.once("error", reject);
    proc.stdin.on("error", reject);
    proc.once("close", (code) => {
      if (code !== 0 || !out) return reject(new Error("DPAPI"));
      resolve(Buffer.from(out, "base64"));
    });
    proc.stdin.end(raw.toString("base64"));
  });
}
function selected(e: Entry) {
  if (e.selectedIds === undefined) return e.catalog;
  const ids = new Set(e.selectedIds);
  return e.catalog.filter((m) => ids.has(m.id));
}
function summary(e: Entry) {
  return { id: e.id, kind: e.kind, label: e.label, api: e.api, count: selected(e).length };
}
function view(entries: Entry[]) {
  return {
    korConnectionsVersion: 1,
    korCatalogVersion: 1,
    connections: entries.map((e) => ({
      ...summary(e),
      baseUrl: e.baseUrl,
      modelIds: e.modelIds,
      selectedIds: e.selectedIds,
      error: e.error,
      catalog: e.catalog.map(({ id, name: title, contextWindow }) => ({
        id,
        name: title,
        contextWindow,
      })),
    })),
  };
}
export class KorConnections {
  private readonly usage = new Map<
    string,
    { time: number; result: ReturnType<typeof fetchConnectionUsage> }
  >();
  private meter(id: string) {
    const e = this.entries.find((c) => c.id === id);
    if (!e) return { error: "Unknown connection" };
    const cached = this.usage.get(id);
    if (cached && Date.now() - cached.time < 30000) return cached.result;
    const result = fetchConnectionUsage(e, this.request);
    this.usage.set(id, { time: Date.now(), result });
    return result;
  }
  private entries: Entry[] = [];
  readonly studio: StudioHost;
  private failed = false;
  private checkedAt = 0;
  hasAutomaticCatalog() {
    return this.entries.some((e) => !e.modelIds?.length);
  }
  async refreshIfDue() {
    if (!this.hasAutomaticCatalog() || Date.now() - this.checkedAt < 15000) return;
    this.checkedAt = Date.now();
    await this.rpc("refresh", {});
  }
  private tail: Promise<unknown> = Promise.resolve();
  private readonly file: string;
  constructor(
    readonly home: string,
    private request = fetch,
  ) {
    this.file = join(home, "kor-models.json");
    this.studio = new StudioHost(home, () => this.entries);
  }
  async load() {
    try {
      const raw = await readFile(this.file);
      const parsed = JSON.parse((await protect(raw, true)).toString());
      this.entries = z
        .array(
          z.object({ catalog: z.array(definition), error: z.string().optional() }).passthrough(),
        )
        .parse(parsed)
        .map((row) => {
          const e = entrySchema.parse(row);
          if (!e.apiKey) throw new Error();
          return Object.assign(e, {
            apiKey: e.apiKey,
            catalog: row.catalog,
            error: row.error,
            studio: Array.isArray(row.studio) ? (row.studio as StudioModel[]) : [],
          });
        });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") this.failed = true;
    }
  }
  models(): KorModel[] {
    return this.entries.flatMap((e) =>
      selected(e).map(
        (m): KorModel => ({
          id: m.id,
          name: m.name,
          contextWindow: m.contextWindow,
          maxTokens: m.maxTokens,
          reasoning: m.reasoning,
          vision: m.vision,
          connectionId: e.id,
          label: e.label,
          baseUrl: e.baseUrl,
          apiKey: e.apiKey,
          api: (
            {
              messages: "anthropic-messages",
              chat: "openai-completions",
              responses: "openai-responses",
            } as const
          )[e.api],
        }),
      ),
    );
  }
  private async store(entries: Entry[]) {
    const tmp = this.file + "." + randomUUID();
    await mkdir(this.home, { recursive: true, mode: 0o700 });
    try {
      await writeFile(tmp, await protect(Buffer.from(JSON.stringify(entries))), {
        mode: 0o600,
        flag: "wx",
      });
      await rename(tmp, this.file);
      this.entries = entries;
      this.usage.clear();
      await this.studio.sourcesChanged();
    } finally {
      await rm(tmp, { force: true });
    }
  }
  private async update(entry: Entry) {
    if (entry.modelIds?.length) {
      entry.catalog = [...new Set(entry.modelIds)].map((id) => ({ id, name: id }));
      entry.studio = studioCatalog(
        { id: entry.id, label: entry.label, kind: entry.kind, api: entry.api },
        entry.catalog,
      );
      return;
    }
    try {
      entry.catalog = await discover(entry, this.request);
      delete entry.error;
    } catch (e) {
      entry.error = e instanceof CatalogFailure ? e.message : "Catalog unavailable";
      if (["HTTP 401", "HTTP 403"].includes(entry.error)) {
        entry.catalog = [];
        entry.studio = [];
      }
    }
  }
  rpc(method: string, input: unknown) {
    if (method === "usage") {
      const id = z.object({ id: z.string() }).safeParse(input);
      return Promise.resolve(id.success ? this.meter(id.data.id) : { error: "Missing connection" });
    }
    const task = this.tail
      .then(() => this.dispatch(method, input))
      .catch(() => ({ error: "Connection storage unavailable" }));
    this.tail = task;
    return task;
  }
  private async prepare(input: unknown) {
    const data = entrySchema.safeParse(input);
    if (!data.success) return { error: "Invalid connection" };
    const value = data.data;
    if (value.modelIds?.length && value.selectedIds !== undefined)
      return { error: "Conflicting selection modes" };
    const prev = this.entries.find((e) => e.id === value.id);
    const apiKey =
      value.apiKey ??
      (prev?.baseUrl === value.baseUrl && prev.kind === value.kind ? prev.apiKey : undefined);
    if (!apiKey) return { error: "Enter a key for this endpoint" };
    const entry: Entry = { ...value, apiKey, catalog: [] };
    await this.update(entry);
    if (entry.error) return { error: entry.error };
    return entry;
  }
  private async dispatch(method: string, input: unknown) {
    if (this.failed) return { error: "Cannot unlock saved connections" };
    let next = this.entries.map((e) => ({ ...e }));
    if (method === "summaries") return this.entries.map(summary);
    if (method === "save" || method === "preview") {
      const entry = await this.prepare(input);
      if ("error" in entry) return { error: entry.error };
      if (method === "preview") return view([entry]);
      next = next.filter((e) => e.id !== entry.id).concat(entry);
    } else if (method === "remove" || method === "refresh") {
      const { id } = z.object({ id: z.string().optional() }).parse(input);
      if (method === "remove") {
        if (!id) return { error: "Missing connection" };
        next = next.filter((e) => e.id !== id);
      } else {
        const targets = next.filter((e) => !id || id === e.id);
        await Promise.all(targets.map((e) => this.update(e)));
      }
    } else if (method !== "list") return { error: "Unknown operation" };
    if (method !== "list" && JSON.stringify(next) !== JSON.stringify(this.entries))
      await this.store(next);
    if (method === "save" || method === "refresh") this.checkedAt = Date.now();
    return view(this.entries);
  }
}
let current: KorConnections | undefined;
export async function refreshKorCatalog() {
  await current?.refreshIfDue();
}
export function getKorModels() {
  return current?.models() ?? [];
}
export async function initializeKor(home: string) {
  const connections = new KorConnections(home);
  await connections.load();
  current = connections;
  return connections;
}
export async function studioRpc(
  home: string,
  account: string,
  projects: string[],
  method: string,
  input: unknown,
) {
  if (!current || current.home !== home) return { studioError: "Studio unavailable" };
  return current.studio.call(account, projects, method, input);
}
export function korRpc(home: string, method: string, input: unknown) {
  if (!current || current.home !== home) throw new Error("Connection storage unavailable");
  return current.rpc(method, input);
}
