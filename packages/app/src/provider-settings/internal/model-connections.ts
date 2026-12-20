import type { DaemonClient } from "@getpaseo/client/internal/daemon-client";
import { z } from "zod";

const connectionsResponse = z.object({
  korConnectionsVersion: z.literal(1),
  connections: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      kind: z.enum(["omniroute", "openai", "anthropic"]),
      baseUrl: z.string(),
      api: z.enum(["responses", "chat", "messages"]),
      modelIds: z.array(z.string()).optional(),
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
  return {
    original,
    id: typeof entry === "string" ? entry : entry.id,
    label: original?.label ?? "",
    kind: original?.kind ?? "omniroute",
    api: original?.api ?? "responses",
    baseUrl: original?.baseUrl ?? "",
    apiKey: "",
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
  return {
    id: draft.id,
    label: draft.label.trim() || brands[draft.kind],
    kind: draft.kind,
    api: draft.api,
    baseUrl,
    ...(apiKey ? { apiKey } : {}),
    ...(modelIds.length ? { modelIds } : {}),
  };
}

type Client = Pick<DaemonClient, "invokePluginRpc">;
type Input = NonNullable<ReturnType<typeof connectionInput>>;
export type Command =
  | ["list", Record<string, never>]
  | ["save", Input]
  | ["refresh" | "remove", { id: string }];

export class ConnectionFailure extends Error {}
export async function callConnections(
  client: Client,
  ...[method, input]: Command
): Promise<Connection[]> {
  // Recheck the live host before transmitting credentials, even when a cached list is available.
  if (method === "save") await callConnections(client, "list", {});
  const response = await client.invokePluginRpc("kor-model-connections", method, input);
  const result = connectionsResponse.safeParse(response);
  if (!result.success) {
    const failure = z.object({ error: z.string() }).safeParse(response);
    if (failure.success) throw new ConnectionFailure(failure.data.error);
    throw new Error("Invalid model connections response");
  }
  return result.data.connections;
}
