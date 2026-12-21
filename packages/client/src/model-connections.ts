import type { StudioActions } from "./studio.js";
import { z } from "zod";
import type { DaemonClient } from "./daemon-client.js";

const connection = z.object({
  id: z.string(),
  label: z.string(),
  kind: z.enum(["omniroute", "openai", "anthropic"]),
  api: z.enum(["responses", "chat", "messages"]),
  count: z.number(),
});
const limit = z.object({
  metric: z.string(),
  window: z.string(),
  limit: z.number(),
  used: z.number().nullable(),
  remaining: z.number().nullable(),
  resetAt: z.string().nullable(),
  resetAfter: z.string().optional(),
});
const account = z.object({
  provider: z.string(),
  ref: z.string(),
  stale: z.boolean(),
  available: z.boolean(),
  fetchedAt: z.string().nullable(),
  windows: z.array(
    z.object({
      name: z.string(),
      usedPercentage: z.number().nullable(),
      remainingPercentage: z.number().nullable(),
      resetAt: z.string().nullable(),
    }),
  ),
});
const usage = z.object({
  status: z.enum(["ok", "unavailable", "unauthorized", "unsupported", "rate_limited"]),
  checkedAt: z.string(),
  budget: z
    .object({
      currency: z.literal("USD"),
      usedUsd: z.number(),
      limitUsd: z.number().nullable(),
      remainingUsd: z.number().nullable(),
      resetAt: z.string().nullable(),
    })
    .nullable(),
  balances: z.array(z.object({ currency: z.string(), remaining: z.number() })),
  limits: z.array(limit),
  accounts: z.array(account),
});
export type ModelConnectionUsage = z.infer<typeof usage>;
export type ModelConnectionSummary = z.infer<typeof connection>;
export function modelConnectionActions(client: Pick<DaemonClient, "invokePluginRpc">) {
  async function read(method: string, input: unknown) {
    const value = await client.invokePluginRpc("kor-model-connections", method, input);
    if (!value || typeof value !== "object" || "error" in value)
      throw new Error("Model connection unavailable");
    return value;
  }
  async function studio<T>(method: string, input: unknown): Promise<T> {
    const response = await client.invokePluginRpc(
      "kor-model-connections",
      "studio." + method,
      input,
    );
    if (!response || typeof response !== "object") throw new Error("Studio unavailable");
    if ("studioError" in response) throw new Error(String(response.studioError));
    return response as T;
  }
  const actions: StudioActions = {
    listStudioModels: (filter) => studio("models", filter ?? {}),
    listStudioJobs: (filter) => studio("jobs", filter ?? {}),
    startStudioJob: (input) => studio("start", input),
    getStudioJob: (id) => studio("get", { id }),
    cancelStudioJob: (id) => studio("cancel", { id }),
    readStudioPreview: (id, index) => studio("preview", { id, index }),
  };
  return {
    ...actions,
    listModelConnections: async () => z.array(connection).parse(await read("summaries", {})),
    getModelConnectionUsage: async (id: string) => usage.parse(await read("usage", { id })),
  };
}
