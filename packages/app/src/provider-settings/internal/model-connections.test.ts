import { describe, expect, it, vi } from "vitest";
import { openConnection, connectionInput, callConnections, selectKind } from "./model-connections";

const entry = {
  id: "model-test",
  label: "Remote",
  kind: "openai",
  api: "chat",
  baseUrl: "https://example.org/v1",
  count: 3,
} as const;
const reply = { korConnectionsVersion: 1, connections: [entry] };

describe("model connections", () => {
  it("never sends credentials before a versioned list succeeds", async () => {
    const invokePluginRpc = vi.fn().mockResolvedValue({ connections: [] });
    const input = connectionInput({ ...openConnection(entry), apiKey: "test-key" });
    if (!input) throw new Error("Missing input");
    await expect(callConnections({ invokePluginRpc }, "save", input)).rejects.toThrow();
    expect(invokePluginRpc.mock.calls).toEqual([["kor-model-connections", "list", {}]]);
  });
  it("preserves safe catalog errors from the daemon", async () => {
    const invokePluginRpc = vi
      .fn()
      .mockResolvedValueOnce(reply)
      .mockResolvedValueOnce({ error: "HTTP 401" });
    const input = connectionInput({ ...openConnection(entry), apiKey: "test-key" });
    if (!input) throw new Error("Missing input");
    await expect(callConnections({ invokePluginRpc }, "save", input)).rejects.toThrow("HTTP 401");
  });
  it("only sends the new key on save and strips extra fields from responses", async () => {
    const invokePluginRpc = vi
      .fn()
      .mockResolvedValue({ ...reply, connections: [{ ...entry, apiKey: "test-key" }] });
    const input = connectionInput({
      ...openConnection(entry),
      apiKey: "test-key",
      models: "a/b/c\na/b/c\nx/y",
    });
    if (!input) throw new Error("Missing input");
    expect(await callConnections({ invokePluginRpc }, "save", input)).toEqual([entry]);
    expect(invokePluginRpc.mock.calls[1]).toEqual([
      "kor-model-connections",
      "save",
      { ...input, apiKey: "test-key", modelIds: ["a/b/c", "x/y"] },
    ]);
  });
  it("preserves a stored key only at the original address, defaults to discovery", () => {
    const draft = openConnection(entry);
    expect(connectionInput(draft)).toEqual({
      id: entry.id,
      label: entry.label,
      kind: entry.kind,
      api: entry.api,
      baseUrl: entry.baseUrl,
    });
    expect(connectionInput({ ...draft, baseUrl: "https://other.example/v1" })).toBeNull();
  });
  it("resets credentials and API on type switch", () => {
    const draft = selectKind({ ...openConnection(entry), apiKey: "test-key" }, "anthropic");
    expect(draft.api).toBe("messages");
    expect(draft.apiKey).toBe("");
    expect(draft.baseUrl).toBe("");
    expect(selectKind(draft, "omniroute").api).toBe("responses");
  });
  it.each([
    "http://remote.example/v1",
    "https://u:p@example.org/v1",
    "https://example.org/v1?key=x",
    "https://example.org/v1#foo",
  ])("blocks unsafe %s", (baseUrl) => {
    expect(connectionInput({ ...openConnection(entry), baseUrl, apiKey: "test-key" })).toBeNull();
  });
});
