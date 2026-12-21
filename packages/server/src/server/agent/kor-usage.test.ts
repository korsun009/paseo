import { it, expect, vi } from "vitest";
import { fetchConnectionUsage } from "./kor-usage.js";
const entry = {
  id: "model-demo",
  kind: "openai",
  apiKey: "mock-unit-key",
  baseUrl: "https://openrouter.ai/api/v1",
};
it("distinguishes upstream credit from a key budget, and never follows a redirect", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: { total_usage: 3, total_credits: 25 } }))
    .mockResolvedValueOnce(
      Response.json({ balance_infos: [{ currency: "CNY", total_balance: "10.5" }] }),
    );
  expect((await fetchConnectionUsage(entry, request)).balances).toEqual([
    { currency: "USD", remaining: 22 },
  ]);
  expect(request).toHaveBeenCalledWith(
    entry.baseUrl + "/credits",
    expect.objectContaining({ redirect: "error" }),
  );
  expect(
    (await fetchConnectionUsage({ ...entry, baseUrl: "https://api.deepseek.com/v1" }, request))
      .balances,
  ).toEqual([{ currency: "CNY", remaining: 10.5 }]);
});
it("reads rate headers, distinguishes missing permissions and never forwards upstream errors", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      new Response("", {
        headers: {
          "anthropic-ratelimit-requests-limit": "20",
          "anthropic-ratelimit-requests-remaining": "4",
        },
      }),
    );
  const e = { ...entry, kind: "anthropic", baseUrl: "https://example.org/v1" };
  expect((await fetchConnectionUsage(e, request)).limits).toMatchObject([
    { metric: "requests", remaining: 4, limit: 20 },
  ]);
  for (const [code, status] of [
    [401, "unauthorized"],
    [403, "unauthorized"],
    [404, "unsupported"],
    [429, "rate_limited"],
    [500, "unavailable"],
  ] as const) {
    request.mockResolvedValueOnce(new Response(entry.apiKey, { status: code }));
    const snapshot = await fetchConnectionUsage(e, request);
    expect(snapshot.status).toBe(status);
    expect(JSON.stringify(snapshot)).not.toContain(entry.apiKey);
    expect(snapshot.budget).toBeNull();
  }
});
