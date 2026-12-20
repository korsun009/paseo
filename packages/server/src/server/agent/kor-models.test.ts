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
