import type { StudioModel, StudioOperation } from "@getpaseo/client";

interface Connection {
  id: string;
  label: string;
  kind: string;
  api: string;
}
type Row = Record<string, unknown>;

// Use public client methods only. Catalog strings must never become request URLs.
const routes = new Map<string, [StudioOperation, string]>([
  ["image", ["image", "images/generations"]],
  ["images", ["image", "images/generations"]],
  ["images-generations", ["image", "images/generations"]],
  ["images-edits", ["image-edit", "images/edits"]],
  ["image-edit", ["image-edit", "images/edits"]],
  ["videos", ["video", "videos"]],
  ["video", ["video", "videos"]],
  ["3d", ["3d", "3d/generations"]],
  ["music", ["music", "music"]],
  ["speech", ["speech", "audio/speech"]],
  ["audio-speech", ["speech", "audio/speech"]],
  ["transcription", ["transcription", "audio/transcriptions"]],
  ["audio-transcriptions", ["transcription", "audio/transcriptions"]],
  ["embedding", ["embedding", "embeddings"]],
  ["embeddings", ["embedding", "embeddings"]],
  ["rerank", ["rerank", "rerank"]],
  ["decisions", ["decision", "decisions"]],
  ["ocr", ["ocr", "ocr"]],
  ["search", ["search", "search"]],
]);

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
}

function record(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : {};
}

function text(value: unknown) {
  return typeof value === "string" && !/\p{Cc}/u.test(value) ? value.trim() : "";
}

function priceFor(row: Row): string | undefined {
  const { input, output } = record(row.pricing);
  const valid = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0;
  if (!valid(input) || !valid(output)) return;
  return `Вход ${input}, выход ${output} USD за 1 млн токенов по каталогу`;
}

function chatRoute(connection: Connection, row: Row, endpoints: string[], type: string) {
  const supports = (s: string) => endpoints.includes(s);
  if (endpoints.length && !["chat", "responses", "messages"].some(supports)) return;
  if (!endpoints.length && type && !["chat", "text", "model", "language", "llm"].includes(type))
    return;
  const outputs = strings(row.output_modalities);
  if (outputs.length && !outputs.includes("text")) return;
  if (connection.kind === "anthropic")
    return !endpoints.length || supports("messages") ? "messages" : undefined;
  if (supports("responses") && !supports("chat")) return "responses";
  if (supports("messages") && !supports("chat")) return;
  if (supports("chat") && !supports("responses")) return "chat/completions";
  if (row.api_format === "responses") return "responses";
  return connection.api === "responses" ? "responses" : "chat/completions";
}

// Mirrors OmniRoute imageRegistryData and nativeGateways. An image input
// on its own does not imply a matching /images/edits handler.
function canEdit(connection: Connection, model: string, inputs: string[], capabilities: Row) {
  if (typeof capabilities.image_edit === "boolean") return capabilities.image_edit;
  if (connection.kind !== "omniroute") return false;
  const [owner, leaf] = model.split("/");
  if (["codex", "cx"].includes(owner)) return true;
  if (owner === "antigravity") return leaf === "gemini-3.1-flash-image";
  return ["routerai", "aitunnel", "proxyapi"].includes(owner) && inputs.includes("image");
}

function operationsFor(connection: Connection, model: string, row: Row) {
  const type = text(row.type ?? row.model_type).toLowerCase();
  const endpoints = strings(row.supported_endpoints);
  const capabilities = record(row.capabilities);
  const inputs = strings(row.input_modalities);
  const operations = new Map<StudioOperation, string>();
  // OmniRoute sometimes reports a generic api_format on video/audio rows.
  // Its explicit endpoint list takes priority, then type/subtype.
  const subtype = type === "audio" ? text(row.subtype) : type;
  const methods = endpoints.length ? endpoints : [type ? subtype : text(row.api_format)];
  if (connection.kind !== "anthropic") {
    for (const method of methods) {
      const pair = routes.get(method);
      if (pair) operations.set(...pair);
    }
    if (operations.has("image")) {
      if (canEdit(connection, model, inputs, capabilities))
        operations.set("image-edit", "images/edits");
      if (inputs.length && !inputs.includes("text")) operations.delete("image");
    }
  }
  const route = chatRoute(connection, row, endpoints, type);
  if (route) {
    if (
      capabilities.vision === true ||
      (capabilities.vision !== false && inputs.includes("image"))
    ) {
      operations.set("vision", route);
    }
    if (capabilities.structured_output === true && !operations.has("decision"))
      operations.set("decision", route);
  }
  return operations;
}

function transportDetail(connection: Connection, model: string, operation: StudioOperation) {
  if (connection.kind === "local") return "Локальная модель";
  if (connection.kind !== "omniroute") return "Прямой API по ключу";
  const [owner, leaf] = model.split("/");
  if (owner === "codex" || owner === "cx") {
    const source = "OmniRoute · ChatGPT через Codex";
    if (operation !== "image" && operation !== "image-edit") return source;
    const mode = leaf?.startsWith("gpt-image-")
      ? "прямой вызов движка изображений"
      : "инструмент image_generation, фактический движок gpt-image-2-codex";
    return source + " · " + mode + " · требуется платная подписка";
  }
  if (owner === "antigravity")
    return "OmniRoute · Gemini через Antigravity (OAuth), доступ зависит от подписки";
  if (owner === "gemini") return "OmniRoute · Gemini API по ключу Google AI Studio";
  if (["routerai", "polza", "proxyapi", "aitunnel", "openai"].includes(owner))
    return "OmniRoute · API поставщика по ключу, возможна оплата";
  return "OmniRoute · способ оплаты не указан";
}

function limits(row: Row) {
  const sizes = strings(row.supported_sizes)
    .filter((s) => /^\d{1,5}x\d{1,5}$/.test(s))
    .slice(0, 8);
  const context = row.context_length;
  return [
    sizes.length ? sizes.join(", ") : "",
    typeof context === "number" && Number.isSafeInteger(context) && context > 0
      ? `контекст ${context} токенов`
      : "",
  ].filter(Boolean);
}

// OmniRoute POST /videos routes only to native gateways. Polza returns an
// external URL, while the host only downloads same-origin /content assets.
function unsupportedReason(
  connection: Connection,
  model: string,
  operation: StudioOperation,
  systemOne: boolean,
) {
  if (
    systemOne ||
    operation === "search" ||
    !["omniroute", "openai", "anthropic"].includes(connection.kind)
  ) {
    return "Этот метод ещё не поддерживается студией";
  }
  if (operation !== "video" && operation !== "3d") return "";
  if (connection.kind !== "omniroute") {
    return operation === "3d" ? "Не поддерживается опрос прямого API 3D" : "";
  }
  const owner = model.split("/")[0];
  if (owner === "polza") return "Получение результата по внешней ссылке недоступно";
  if (owner === "routerai") return "";
  if (operation === "video" && ["proxyapi", "aitunnel"].includes(owner)) return "";
  return "Для этого источника нет подходящего маршрута OmniRoute";
}

export function studioCatalog(connection: Connection, rows: Row[]): StudioModel[] {
  const results = new Map<string, StudioModel>();
  for (const row of rows) {
    const model = text(row.id);
    if (
      !model ||
      model.length > 512 ||
      /(^|\/)\.{1,2}(\/|$)/.test(model) ||
      row.supported_in_api === false
    )
      continue;
    const name = text(row.display_name) || text(row.name) || model;
    for (const [operation, route] of operationsFor(connection, model, row)) {
      // System One has a different request schema than OpenAI Decisions.
      const systemOne = route === "decisions" && row.api_format === "systemone";
      const reason = unsupportedReason(connection, model, operation, systemOne);
      const verified = !reason;
      const detail = [transportDetail(connection, model, operation), ...limits(row), reason]
        .filter(Boolean)
        .join(" · ");
      results.set(model + " " + operation, {
        connectionId: connection.id,
        source: connection.label,
        model,
        name,
        operation,
        route: systemOne ? "systemone" : route,
        verified,
        detail,
        price: priceFor(row),
      });
    }
  }
  return [...results.values()];
}
