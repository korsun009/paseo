import type { ModelConnectionUsage } from "@getpaseo/client";
import { createHash } from "node:crypto";
import { z } from "zod";

interface Connection {
  id: string;
  kind: string;
  baseUrl: string;
  apiKey: string;
}
type Usage = ModelConnectionUsage;
const num = z.number().finite();
const date = z
  .string()
  .datetime({ offset: true })
  .nullish()
  .transform((v) => v ?? null);
const pct = num
  .min(0)
  .max(100)
  .nullish()
  .transform((v) => v ?? null);
const quota = z.object({ usedPercentage: pct, remainingPercentage: pct, resetAt: date });
const account = z.object({
  provider: z.string().max(128),
  connectionId: z.string(),
  stale: z.boolean().optional(),
  available: z.boolean().optional(),
  fetchedAt: date,
  quotas: z.record(z.string().max(256), quota).nullish(),
});
const statusSchema = z.object({
  usage: z.object({
    cost: z.object({
      usedUsd: num,
      remainingUsd: num.nullable(),
      limitUsd: num.nullable(),
      resetAt: date,
    }),
  }),
  limits: z
    .array(
      z.object({
        metric: z.enum(["usd", "tokens", "requests"]),
        window: z.string().max(64),
        limit: num,
        remaining: num,
        used: num,
        resetAt: date,
      }),
    )
    .optional(),
  accountQuotas: z.array(account).optional(),
  accountQuota: account.optional(),
});
async function json(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing usage data");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > 1024 * 1024) {
      await reader.cancel();
      throw new Error("Usage response too large");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString()) as unknown;
}
function headerLimits(headers: Headers): Usage["limits"] {
  const limits: Usage["limits"] = [];
  for (const metric of ["requests", "tokens", "input-tokens", "output-tokens"]) {
    for (const prefix of ["x-ratelimit-", "anthropic-ratelimit-"]) {
      const read = (key: string) =>
        headers.get(prefix + (prefix.startsWith("x-") ? key + "-" + metric : metric + "-" + key));
      const limit = read("limit"),
        remaining = read("remaining"),
        reset = read("reset");
      if (!limit || !remaining || !Number.isFinite(+limit) || !Number.isFinite(+remaining))
        continue;
      const resetAt =
        reset && Number.isFinite(Date.parse(reset)) && reset.includes("T") ? reset : null;
      limits.push({
        metric,
        window: "rate",
        limit: +limit,
        remaining: +remaining,
        used: Math.max(0, +limit - +remaining),
        resetAt,
        ...(reset && !resetAt && /^[0-9.hmsd]+$/.test(reset) ? { resetAfter: reset } : {}),
      });
      break;
    }
  }
  return limits;
}
function usageTarget(e: Connection) {
  const omni = e.kind === "omniroute";
  const router = e.baseUrl === "https://openrouter.ai/api/v1" && !omni;
  const deepseek =
    ["https://api.deepseek.com", "https://api.deepseek.com/v1"].includes(e.baseUrl) && !omni;
  let url = e.baseUrl + "/models";
  if (omni) url = e.baseUrl + "/me/status";
  else if (router) url = e.baseUrl + "/credits";
  else if (deepseek) url = "https://api.deepseek.com/user/balance";
  return { url, omni, router, deepseek };
}
export async function fetchConnectionUsage(e: Connection, request: typeof fetch): Promise<Usage> {
  const result: Usage = {
    status: "unavailable",
    checkedAt: new Date().toISOString(),
    budget: null,
    balances: [],
    accounts: [],
    limits: [],
  };
  const { url, omni, router, deepseek } = usageTarget(e);
  try {
    const headers: Record<string, string> =
      e.kind === "anthropic"
        ? { "x-api-key": e.apiKey, "anthropic-version": "2023-06-01" }
        : { Authorization: "Bearer " + e.apiKey };
    const res = await request(url, {
      headers,
      signal: AbortSignal.timeout(10000),
      redirect: "error",
      cache: "no-store",
    });
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status === 401 || res.status === 403) result.status = "unauthorized";
      if (res.status === 404 || res.status === 405) result.status = "unsupported";
      if (res.status === 429) result.status = "rate_limited";
      return result;
    }
    if (omni) {
      const s = statusSchema.parse(await json(res));
      result.budget = { currency: "USD", ...s.usage.cost };
      result.limits = s.limits ?? [];
      result.accounts = (s.accountQuotas ?? (s.accountQuota ? [s.accountQuota] : [])).map((a) => ({
        provider: a.provider,
        ref: createHash("sha256")
          .update(JSON.stringify([e.id, a.provider, a.connectionId]))
          .digest("hex")
          .slice(0, 20),
        available: a.available ?? Boolean(a.quotas),
        stale: a.stale ?? false,
        fetchedAt: a.fetchedAt,
        windows: Object.entries(a.quotas ?? {}).map(([name, value]) => ({
          name,
          usedPercentage: value.usedPercentage,
          remainingPercentage: value.remainingPercentage,
          resetAt: value.resetAt,
        })),
      }));
    } else if (router) {
      const { data } = z
        .object({ data: z.object({ total_credits: num, total_usage: num }) })
        .parse(await json(res));
      result.balances.push({ currency: "USD", remaining: data.total_credits - data.total_usage });
    } else if (deepseek) {
      const { balance_infos } = z
        .object({
          balance_infos: z.array(
            z.object({
              currency: z.enum(["CNY", "USD"]),
              total_balance: z.string().min(1).transform(Number).pipe(num),
            }),
          ),
        })
        .parse(await json(res));
      result.balances = balance_infos.map((b) => ({
        currency: b.currency,
        remaining: b.total_balance,
      }));
    } else {
      await res.body?.cancel();
      result.limits = headerLimits(res.headers);
      if (!result.limits.length) return { ...result, status: "unsupported" };
    }
    if (JSON.stringify(result).includes(e.apiKey) && e.apiKey.length >= 8)
      throw new Error("Unsafe response");
    return { ...result, status: "ok" };
  } catch {
    return {
      status: "unavailable",
      checkedAt: result.checkedAt,
      budget: null,
      balances: [],
      accounts: [],
      limits: [],
    };
  }
}
