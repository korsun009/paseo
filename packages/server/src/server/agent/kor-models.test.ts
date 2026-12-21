import { it, expect, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { join } from "node:path";
import { KorConnections } from "./kor-models.js";
it("preserves scoped models, pagination, limits and keys through offline refresh and removal", async () => {
  const home = await createTempDir("kor-models-");
  const entry = {
    id: "model-test",
    kind: "omniroute",
    api: "responses",
    label: "Test",
    baseUrl: "https://example.org/v1",
    apiKey: "mock-secret",
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        data: [
          {
            id: "a/b/c",
            context_length: 8192,
            max_output_tokens: 512,
            capabilities: { vision: true },
          },
          { id: "embed", type: "embedding" },
          { id: "no-tools", capabilities: { tools: false } },
          { id: "chat-only", supported_endpoints: ["/v1/chat/completions"] },
        ],
        has_more: true,
        last_id: "a/b/c",
      }),
    )
    .mockResolvedValueOnce(Response.json({ data: [{ id: "x", max_input_tokens: 8000 }] }))
    .mockResolvedValueOnce(new Response("", { status: 503 }));
  try {
    const s = new KorConnections(home, request);
    const reply = await s.rpc("save", entry);
    expect(JSON.stringify(reply)).not.toContain(entry.apiKey);
    expect(s.models()).toHaveLength(2);
    expect(s.models()[0]).toMatchObject({
      id: "a/b/c",
      contextWindow: 8192,
      maxTokens: 512,
      vision: true,
    });
    expect(s.models()[1].contextWindow).toBeUndefined();
    expect(request.mock.calls[1][0].toString()).toContain("after=a%2Fb%2Fc");
    expect(JSON.stringify(await s.rpc("refresh", { id: entry.id }))).toContain("503");
    expect(s.models()).toHaveLength(2);
    const restored = new KorConnections(home, request);
    await restored.load();
    expect(restored.models()).toHaveLength(2);
    expect(
      await restored.rpc("save", { ...entry, baseUrl: "https://other.invalid", apiKey: undefined }),
    ).toHaveProperty("error");
    expect(
      await restored.rpc("save", { ...entry, baseUrl: "http://other.invalid" }),
    ).toHaveProperty("error");
    expect(request).toHaveBeenCalledTimes(3);
    if (process.platform === "win32")
      expect(await readFile(join(home, "kor-models.json"), "utf8")).not.toContain(entry.apiKey);
    await restored.rpc("remove", { id: entry.id });
    expect(restored.models()).toEqual([]);
  } finally {
    await removeTempDir(home);
  }
}, 20000);
it("previews without persistence and keeps only selected models across refresh and reload", async () => {
  const home = await createTempDir("kor-filter-");
  const request = vi.fn(async () =>
    Response.json({
      data: [
        { id: "cx/a", context_length: 12345 },
        { id: "cx/b" },
        { id: "video-only", output_modalities: ["video"] },
      ],
    }),
  );
  const e = {
    id: "model-123",
    kind: "omniroute",
    api: "responses",
    label: "Lab",
    baseUrl: "https://example.org/v1",
    apiKey: "fake-demo",
  };
  try {
    const s = new KorConnections(home, request);
    expect(await s.rpc("preview", e)).toMatchObject({
      korCatalogVersion: 1,
      connections: [{ count: 2 }],
    });
    expect(s.models()).toHaveLength(0);
    expect(await s.rpc("save", { ...e, selectedIds: ["cx/a"] })).toMatchObject({
      connections: [{ count: 1, catalog: [{ id: "cx/a" }, { id: "cx/b" }] }],
    });
    const restored = new KorConnections(home, request);
    await restored.load();
    await restored.rpc("refresh", {});
    expect(restored.models()).toMatchObject([{ id: "cx/a", contextWindow: 12345 }]);
    await restored.rpc("save", { ...e, selectedIds: [] });
    expect(restored.models()).toHaveLength(0);
    await restored.rpc("save", e);
    expect(restored.models()).toHaveLength(2);
  } finally {
    await removeTempDir(home);
  }
}, 20000);
it("returns only normalized metering data and never exposes a credential or a management endpoint", async () => {
  const home = await createTempDir("kor-meter-");
  try {
    const request = vi.fn(async () =>
      Response.json({
        apiKey: { name: "private" },
        usage: { cost: { usedUsd: 5, remainingUsd: 25, limitUsd: 30 } },
        limits: [{ metric: "requests", window: "minute", used: 1, remaining: 9, limit: 10 }],
        accountQuotas: [
          {
            provider: "codex",
            label: "private",
            connectionId: "private",
            quotas: { weekly: { remainingPercentage: 73, usedPercentage: 27 } },
          },
        ],
      }),
    );
    const s = new KorConnections(home, request);
    const e = {
      id: "model-abc",
      kind: "omniroute",
      api: "responses",
      label: "Lab",
      baseUrl: "https://example.org/v1",
      apiKey: "fake-demo",
      modelIds: ["cx/a"],
    };
    await s.rpc("save", e);
    const data = await s.rpc("usage", { id: e.id, url: "https://other.invalid" });
    expect(request).toHaveBeenCalledWith(
      "https://example.org/v1/me/status",
      expect.objectContaining({ redirect: "error" }),
    );
    expect(data).toMatchObject({
      status: "ok",
      budget: { remainingUsd: 25 },
      accounts: [{ provider: "codex", windows: [{ name: "weekly", remainingPercentage: 73 }] }],
    });
    expect(JSON.stringify(data)).not.toMatch(/private|fake-demo/);
    await s.rpc("usage", { id: e.id });
    expect(request).toHaveBeenCalledTimes(1);
    await s.rpc("remove", { id: e.id });
    expect(await s.rpc("usage", { id: e.id })).toHaveProperty("error");
  } finally {
    await removeTempDir(home);
  }
}, 20000);
