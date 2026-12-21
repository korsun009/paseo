import { test, expect, vi } from "vitest";
import { runStudioTransport, StudioTransportError } from "./kor-studio-transport.js";
import type { StudioInput } from "@getpaseo/client";

vi.mock("node:timers/promises", () => ({ setTimeout: async () => undefined }));

function setup(patch: Partial<StudioInput> = {}, ...responses: Response[]) {
  const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error("Unexpected network call");
    return next;
  });
  const controller = new AbortController();
  const opts = {
    input: {
      project: "test",
      session: "s",
      requestId: "req",
      connectionId: "c",
      operation: "image",
      route: "images/generations",
      model: "codex/gpt-image-2",
      prompt: "rain",
      ...patch,
    } satisfies StudioInput,
    connection: {
      kind: "omniroute",
      api: "responses",
      baseUrl: "https://studio.invalid/v1",
      apiKey: "private-test-key",
    },
    onProgress: vi.fn(),
    onRemote: vi.fn(async (_id: string) => {}),
    signal: controller.signal,
    request,
  };
  return { opts, request, controller };
}
const image = { name: "input.png", mime: "image/png", bytes: Buffer.from("image") };
const ticket = "A".repeat(48);
const video = { operation: "video", route: "videos", model: "routerai/org/video" } as const;

test.each(["codex/gpt-image-2", "antigravity/gemini-image", "openai/gpt-image-1"])(
  "preserves explicit image route %s",
  async (model) => {
    const { opts, request } = setup({ model }, Response.json({ data: [{ b64_json: "aW1hZ2U=" }] }));
    expect((await runStudioTransport(opts)).files?.[0].bytes).toEqual(image.bytes);
    expect(request.mock.calls[0][0]).toBe("https://studio.invalid/v1/images/generations");
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
      model,
      prompt: "rain",
    });
    expect(request.mock.calls[0][1]?.redirect).toBe("error");
  },
);

test.each([
  ["image-edit", "images/edits", "image"],
  ["transcription", "audio/transcriptions", "file"],
] as const)("uses multipart data for %s", async (operation, route, field) => {
  const { opts, request } = setup(
    { operation, route },
    Response.json(
      operation === "transcription" ? { text: "ok" } : { data: [{ b64_json: "aW1hZ2U=" }] },
    ),
  );
  await runStudioTransport({
    ...opts,
    file: field === "image" ? image : { ...image, mime: "audio/mpeg", name: "clip.mp3" },
  });
  const form = request.mock.calls[0][1]?.body as FormData;
  expect(form.get(field)).toBeInstanceOf(Blob);
  expect(form.get("model")).toBe(opts.input.model);
});

test("persists remote task before polling and never resubmits after restart", async () => {
  const { opts, request } = setup(
    video,
    Response.json({ id: ticket, polling_url: "/v1/gateway-jobs/" + ticket, status: "queued" }),
    Response.json({ status: "completed" }),
    new Response("movie", { headers: { "content-type": "video/mp4" } }),
  );
  const result = await runStudioTransport(opts);
  expect(result.files?.[0].mime).toBe("video/mp4");
  expect(opts.onRemote).toHaveBeenCalledWith(ticket);
  expect(opts.onRemote.mock.invocationCallOrder[0]).toBeLessThan(
    request.mock.invocationCallOrder[1],
  );
  expect(request.mock.calls.map(([url]) => String(url).split("/v1/")[1])).toEqual([
    "videos",
    "gateway-jobs/" + ticket,
    "gateway-jobs/" + ticket + "/content",
  ]);
  const retry = setup(
    video,
    Response.json({ status: "completed" }),
    new Response("movie", { headers: { "content-type": "video/mp4" } }),
  );
  await runStudioTransport({ ...retry.opts, remoteId: ticket });
  expect(retry.request.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
});

test("rejects foreign paths, mismatched operations and invalid tickets before the first call", async () => {
  for (const route of ["../admin", "https://evil.invalid", "images/edits", "search"]) {
    const { opts, request } = setup({ route });
    await expect(runStudioTransport(opts)).rejects.toBeInstanceOf(StudioTransportError);
    expect(request).not.toHaveBeenCalled();
  }
  const { opts, request } = setup(video);
  await expect(runStudioTransport({ ...opts, remoteId: "../admin" })).rejects.toBeInstanceOf(
    StudioTransportError,
  );
  expect(request).not.toHaveBeenCalled();
});

test("keeps secrets, external links and provider diagnostics private", async () => {
  for (const response of [
    new Response("private-test-key https://evil.invalid", { status: 429 }),
    Response.json({ data: [{ url: "https://evil.invalid" }] }),
    new Response("bad", { headers: { "content-length": "9999999999" } }),
  ]) {
    const { opts, request } = setup({}, response);
    await expect(runStudioTransport(opts)).rejects.toThrow(
      /^(?!.*(?:private-test-key|evil.invalid)).+/,
    );
    expect(request).toHaveBeenCalledTimes(1);
  }
});

test("reports local abort without attempting remote deletion", async () => {
  const { opts, request, controller } = setup(video);
  controller.abort();
  await expect(runStudioTransport({ ...opts, remoteId: ticket })).rejects.toThrow(/локально/);
  expect(request).not.toHaveBeenCalled();
});

test("restores 3D polling, reports progress and retrieves only GLB on the same origin", async () => {
  const { opts, request } = setup(
    { operation: "3d", route: "3d/generations", model: "routerai/tripo3d/tripo-3.5" },
    Response.json({ status: "processing", progress: 35 }),
    Response.json({ status: "succeeded" }),
    new Response("glTF", { headers: { "content-type": "application/octet-stream" } }),
  );

  const result = runStudioTransport({ ...opts, remoteId: ticket });

  expect((await result).files?.[0].mime).toBe("model/gltf-binary");
  expect(opts.onProgress).toHaveBeenCalledWith(35);
  expect(request.mock.calls[2][0]).toBe(
    "https://studio.invalid/v1/gateway-jobs/" + ticket + "/content?asset=glb",
  );
});

test("supports OpenAI video IDs without using a remote URL", async () => {
  const { opts, request } = setup(
    { ...video, model: "sora-2" },
    Response.json({ id: "video_42", status: "queued" }),
    Response.json({ status: "completed" }),
    new Response("movie", { headers: { "content-type": "video/mp4" } }),
  );
  opts.connection.kind = "openai";
  await runStudioTransport(opts);
  expect(request.mock.calls[2][0]).toBe("https://studio.invalid/v1/videos/video_42/content");
});

test.each([
  ["embedding", "embeddings", { data: [{ embedding: [1, 2] }] }, "[[1,2]]"],
  ["rerank", "rerank", { results: [{ index: 1 }] }, '[{"index":1}]'],
  ["decision", "decisions", { answers: [{ value: "yes" }] }, '[{"value":"yes"}]'],
  [
    "decision",
    "chat/completions",
    { choices: [{ message: { content: '{"choice":"yes"}' } }] },
    "yes",
  ],
  ["decision", "responses", { output: [{ content: [{ text: '{"choice":"no"}' }] }] }, "no"],
  ["decision", "messages", { content: [{ text: '{"choice":"yes"}' }] }, "yes"],
  ["ocr", "ocr", { pages: [{ markdown: "recognized" }] }, "recognized"],
  ["vision", "messages", { content: [{ text: "photo" }] }, "photo"],
  ["vision", "responses", { output_text: "picture" }, "picture"],
  ["vision", "chat/completions", { choices: [{ message: { content: "drawing" } }] }, "drawing"],
] as const)("handles %s through %s", async (operation, route, response, text) => {
  const { opts, request } = setup(
    { operation, route, items: ["yes", "no"], model: "vendor/family/x" },
    Response.json(response),
  );
  if (route === "messages") opts.connection.kind = "anthropic";
  expect((await runStudioTransport({ ...opts, file: image })).text).toBe(text);
  const init = request.mock.calls[0][1];
  const headers = new Headers(init?.headers);
  expect(headers.has("x-api-key")).toBe(route === "messages");
  expect(headers.has("Authorization")).toBe(route !== "messages");
  const body = JSON.parse(String(init?.body));
  expect(body.model).toBe("vendor/family/x");
  if (route === "decisions")
    expect(body.questions[0].choices).toEqual([{ value: "yes" }, { value: "no" }]);
  if (operation === "vision" || operation === "ocr")
    expect(String(init?.body)).toContain("aW1hZ2U=");
});

test.each([
  ["speech", "audio/speech"],
  ["music", "music"],
] as const)("receives %s audio", async (operation, route) => {
  const { opts } = setup(
    { operation, route, voice: "alloy" },
    new Response("sound", { headers: { "content-type": "audio/mpeg" } }),
  );
  expect((await runStudioTransport(opts)).files?.[0].mime).toBe("audio/mpeg");
});

test("does not use foreign polling URLs or forward remote errors", async () => {
  const { opts, request } = setup(
    video,
    Response.json({ id: ticket, polling_url: "https://evil.invalid" }),
  );
  await expect(runStudioTransport(opts)).rejects.toBeInstanceOf(StudioTransportError);
  expect(request).toHaveBeenCalledTimes(1);
  const failed = setup(video, Response.json({ status: "failed", error: "private-test-key" }));
  await expect(runStudioTransport({ ...failed.opts, remoteId: ticket })).rejects.toThrow(
    "Поставщик не выполнил задание.",
  );
});

test("retries transient reads without ever retrying a submission", async () => {
  const submission = setup(video, new Response(null, { status: 503 }));
  await expect(runStudioTransport(submission.opts)).rejects.toThrow("HTTP 503");
  expect(submission.request).toHaveBeenCalledTimes(1);
  const resumed = setup(
    video,
    new Response(null, { status: 503 }),
    Response.json({ status: "completed" }),
    new Response("movie", { headers: { "content-type": "video/mp4" } }),
  );
  await runStudioTransport({ ...resumed.opts, remoteId: ticket });
  expect(resumed.request.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "GET", "GET"]);
});

test("restores Polza transcription using the returned ticket without the original upload", async () => {
  const restored = setup(
    { operation: "transcription", route: "audio/transcriptions", model: "polza/whisper" },
    Response.json({ status: "completed", result: { text: "test words" } }),
  );
  expect(await runStudioTransport({ ...restored.opts, remoteId: ticket })).toEqual({
    text: "test words",
  });
  expect(restored.request).toHaveBeenCalledTimes(1);
  expect(restored.request.mock.calls[0][1]?.body).toBeUndefined();
});

test("rejects a second paid route when a subscription returns an error", async () => {
  const { opts, request } = setup(
    {},
    new Response(null, { status: 403 }),
    Response.json({ data: [{ b64_json: "aW1hZ2U=" }] }),
  );
  await expect(runStudioTransport(opts)).rejects.toThrow("HTTP 403");
  expect(request).toHaveBeenCalledTimes(1);
});
