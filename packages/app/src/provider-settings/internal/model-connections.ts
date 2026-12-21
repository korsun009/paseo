import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { z } from "zod";

const connectionsResponse = z.object({
  korCatalogVersion: z.literal(1).optional(),
  korConnectionsVersion: z.literal(1),
  connections: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      kind: z.enum(["omniroute", "openai", "anthropic"]),
      baseUrl: z.string(),
      api: z.enum(["responses", "chat", "messages"]),
      modelIds: z.array(z.string()).optional(),
      catalog: z
        .array(z.object({ id: z.string(), name: z.string(), contextWindow: z.number().optional() }))
        .optional(),
      selectedIds: z.array(z.string()).optional(),
      count: z.number(),
      error: z.string().optional(),
    }),
  ),
});
export type Connection = z.infer<typeof connectionsResponse>["connections"][number];
export type Kind = Connection["kind"];
export const brands = { omniroute: "OmniRoute", openai: "OpenAI", anthropic: "Anthropic" };
export const protocols = { responses: "Responses", chat: "Chat Completions", messages: "Messages" };

export function openConnection(entry: Connection | string) {
  const original = typeof entry === "string" ? null : entry;
  const manual = Boolean(original?.modelIds?.length);
  return {
    original,
    id: typeof entry === "string" ? entry : entry.id,
    label: original?.label ?? "",
    kind: original?.kind ?? "omniroute",
    api: original?.api ?? "responses",
    baseUrl: original?.baseUrl ?? "",
    apiKey: "",
    catalog: manual ? undefined : original?.catalog,
    selectedIds: original?.selectedIds,
    manual,
    models: original?.modelIds?.join("\n") ?? "",
  };
}
export type Draft = ReturnType<typeof openConnection>;

export function selectKind(draft: Draft, kind: Kind): Draft {
  if (draft.kind === kind) return draft;
  return {
    ...draft,
    kind,
    api: kind === "anthropic" ? "messages" : "responses",
    baseUrl: "",
    apiKey: "",
    models: "",
    manual: false,
    catalog: undefined,
    selectedIds: undefined,
  };
}

export function validAddress(value: string) {
  try {
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      !/[?#]/.test(value) &&
      (url.protocol === "https:" ||
        (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    );
  } catch {
    return false;
  }
}

export function connectionInput(draft: Draft) {
  const baseUrl = draft.baseUrl.trim();
  const apiKey = draft.apiKey.trim();
  if (
    !validAddress(baseUrl) ||
    (!apiKey && (draft.original?.baseUrl !== baseUrl || draft.original.kind !== draft.kind))
  )
    return null;
  const modelIds = [
    ...new Set(
      draft.models
        .split(/[,\n]/)
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ];
  if (draft.manual && !modelIds.length) return null;
  return {
    id: draft.id,
    label: draft.label.trim() || brands[draft.kind],
    kind: draft.kind,
    api: draft.api,
    baseUrl,
    ...(apiKey ? { apiKey } : {}),
    ...(draft.manual ? { modelIds } : {}),
    ...(!draft.manual && draft.selectedIds !== undefined ? { selectedIds: draft.selectedIds } : {}),
  };
}

type Client = Pick<DaemonClient, "invokePluginRpc">;
type Input = NonNullable<ReturnType<typeof connectionInput>>;
export type Command =
  | ["list", Record<string, never>]
  | ["save" | "preview", Input]
  | ["refresh" | "remove", { id: string }];

export type CatalogItem = NonNullable<Connection["catalog"]>[number];
export function modelSource(id: string) {
  const slash = id.indexOf("/");
  return slash > 0 ? id.slice(0, slash) : null;
}
export function filterCatalog(catalog: CatalogItem[], source: string | null, query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  return catalog.filter((item) => {
    if (source !== "" && modelSource(item.id) !== source) return false;
    const text = (item.name + " " + item.id).toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}
export function changeSelection(
  catalog: CatalogItem[],
  selected: string[] | undefined,
  matched: CatalogItem[],
  include: boolean,
) {
  if (selected === undefined && include) return undefined;
  const next = new Set(selected ?? catalog.map((item) => item.id));
  for (const item of matched) {
    if (include) next.add(item.id);
    else next.delete(item.id);
  }
  return [...next];
}

export class CatalogUnsupported extends Error {}
export class ConnectionFailure extends Error {}
export async function callConnections(
  client: Client,
  ...[method, input]: Command
): Promise<Connection[]> {
  // Recheck the live host before transmitting credentials, even when a cached list is available.
  if (method === "save" || method === "preview") {
    const host = parseConnections(
      await client.invokePluginRpc("kor-model-connections", "list", {}),
    );
    if ((method === "preview" || input.selectedIds !== undefined) && !host.korCatalogVersion)
      throw new CatalogUnsupported();
    if (method === "preview") {
      const { id, kind, label, api, baseUrl, apiKey } = input;
      const preview = parseConnections(
        await client.invokePluginRpc("kor-model-connections", method, {
          id,
          kind,
          label,
          api,
          baseUrl,
          ...(apiKey ? { apiKey } : {}),
        }),
      );
      const [entry] = preview.connections;
      if (!entry?.catalog || entry.id !== id || preview.connections.length !== 1)
        throw new Error("Invalid preview");
      return preview.connections;
    }
  }
  return parseConnections(await client.invokePluginRpc("kor-model-connections", method, input))
    .connections;
}

function parseConnections(response: unknown) {
  const result = connectionsResponse.safeParse(response);
  if (!result.success) {
    const failure = z.object({ error: z.string() }).safeParse(response);
    if (failure.success) throw new ConnectionFailure(failure.data.error);
    throw new Error("Invalid model connections response");
  }
  return result.data;
}
