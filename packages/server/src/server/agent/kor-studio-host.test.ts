import { it, expect, vi } from "vitest";
import { createTempDir, removeTempDir } from "../../test-utils/temp-dir.js";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { StudioHost } from "./kor-studio-host.js";
import type { StudioJob, StudioModel } from "@getpaseo/client";
const model: StudioModel = {
  connectionId: "lab",
  model: "family/test",
  source: "Lab",
  name: "Test",
  verified: true,
  operation: "image",
  route: "images/generations",
};
const connection = {
  id: "lab",
  apiKey: "hidden-value",
  baseUrl: "https://example.org/v1",
  kind: "omniroute",
  api: "responses",
  studio: [model],
};
it("isolates accounts and workspaces, persists output and deduplicates starts across restarts", async () => {
  const home = await createTempDir("studio-");
  try {
    const project = join(home, "work");
    await mkdir(project);
    const input = { ...model, project, requestId: "req", session: "lab", prompt: "picture" };
    const run = vi.fn(async () => ({ files: [{ mime: "image/png", bytes: Buffer.from("test") }] }));
    const host = new StudioHost(home, () => [connection], run);
    const start = () => host.call("alice", [project], "start", input);
    expect(await host.call("alice", [], "start", input)).toHaveProperty("studioError");
    expect(
      await host.call("alice", [project], "start", { ...input, route: "billing" }),
    ).toHaveProperty("studioError");
    const [job, b] = (await Promise.all([start(), start()])) as StudioJob[];
    expect(job.id).toBe(b.id);
    await vi.waitFor(async () =>
      expect(await host.call("alice", [project], "get", job)).toMatchObject({
        status: "completed",
      }),
    );
    const restored = new StudioHost(home, () => [connection], run);
    const result = (await restored.call("alice", [project], "start", input)) as StudioJob;
    expect(result.status).toBe("completed");
    expect(run).toHaveBeenCalledTimes(1);
    expect(await readFile(join(project, result.files[0]), "utf8")).toBe("test");
    expect(await restored.call("bob", [project], "jobs", {})).toEqual([]);
    expect(
      await restored.call("alice", [home], "preview", { id: job.id, index: 0 }),
    ).toHaveProperty("studioError");
    expect(
      await restored.call("alice", [project], "start", { ...input, prompt: "changed" }),
    ).toHaveProperty("studioError");
    expect(JSON.stringify(result)).not.toContain("hidden-value");
    await writeFile(join(home, "private.png"), "no");
    expect(await startWithPath("../private.png")).toHaveProperty("studioError");
    function startWithPath(inputPath: string) {
      return host.call("alice", [project], "start", { ...input, requestId: "bad", inputPath });
    }
  } finally {
    await removeTempDir(home);
  }
});
it("does not submit a second request after cancellation", async () => {
  const home = await createTempDir("studio-");
  try {
    const run = vi.fn(async ({ signal }: { signal: AbortSignal }) => {
      await new Promise<void>((r) => signal.addEventListener("abort", () => r(), { once: true }));
      return { text: "late" };
    });
    const host = new StudioHost(home, () => [connection], run);
    const input = {
      ...model,
      project: home,
      session: "test",
      requestId: "cancel",
      prompt: "cancel",
    };
    const job = (await host.call("a", [home], "start", input)) as StudioJob;
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    await host.call("a", [home], "cancel", { id: job.id });
    expect(await host.call("a", [home], "start", input)).toMatchObject({ status: "cancelled" });
    expect(run).toHaveBeenCalledTimes(1);
  } finally {
    await removeTempDir(home);
  }
});
it("blocks unsupported routes, stops on key rotation and never resubmits after a restart", async () => {
  const home = await createTempDir("studio-");
  try {
    let source = { ...connection, studio: [{ ...model, verified: false }] };
    const input = { ...model, project: home, requestId: "req", session: "lab", prompt: "picture" };
    const run = vi.fn(async ({ signal }: { signal: AbortSignal }) => {
      await new Promise<void>((r) => signal.addEventListener("abort", () => r(), { once: true }));
      return { text: "late" };
    });
    const create = () => new StudioHost(home, () => [source], run);
    const host = create();
    expect(await host.call("a", [home], "start", input)).toHaveProperty("studioError");
    expect(run).not.toHaveBeenCalled();
    source = connection;
    const job = (await host.call("a", [home], "start", input)) as StudioJob;
    expect(await create().call("a", [home], "get", job)).toMatchObject({ status: "interrupted" });
    source = { ...connection, apiKey: "rotated" };
    await host.sourcesChanged();
    expect(run.mock.calls[0][0].signal.aborted).toBe(true);
    expect(await host.call("a", [home], "start", input)).toMatchObject({ status: "interrupted" });
    expect(run).toHaveBeenCalledTimes(1);
  } finally {
    await removeTempDir(home);
  }
});
it("saves long output even when history is truncated", async () => {
  const home = await createTempDir("studio-");
  try {
    const text = "abc".repeat(6000);
    const host = new StudioHost(
      home,
      () => [connection],
      async () => ({ text }),
    );
    await host.call("a", [home], "start", {
      ...model,
      project: home,
      requestId: "req",
      session: "lab",
      prompt: "text",
    });
    await vi.waitFor(async () => {
      const [job] = (await host.call("a", [home], "jobs", {})) as StudioJob[];
      expect(job.status).toBe("completed");
      expect(job.text).toHaveLength(1000);
      expect(await readFile(join(home, job.files[0]), "utf8")).toBe(text);
    });
  } finally {
    await removeTempDir(home);
  }
});
it("continues a saved ticket without sending another submission", async () => {
  const home = await createTempDir("studio-");
  try {
    const input = { ...model, project: home, requestId: "video", session: "lab", prompt: "movie" };
    let saved = false;
    const first = new StudioHost(
      home,
      () => [connection],
      async ({ onRemote }) => {
        await onRemote("ticket");
        saved = true;
        return new Promise<never>(() => {});
      },
    );
    const job = (await first.call("alice", [home], "start", input)) as StudioJob;
    await vi.waitFor(() => expect(saved).toBe(true));
    const observed: (string | undefined)[] = [];
    const restarted = new StudioHost(
      home,
      () => [connection],
      async ({ remoteId }) => {
        observed.push(remoteId);
        return { text: "ready" };
      },
    );
    await vi.waitFor(async () =>
      expect(await restarted.call("alice", [home], "get", job)).toMatchObject({
        status: "completed",
        text: "ready",
      }),
    );
    expect(observed).toEqual(["ticket"]);
  } finally {
    await removeTempDir(home);
  }
});
