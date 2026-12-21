import { describe, it, expect } from "vitest";
import { buildInputs, draftFor, isRelative, routeKey } from "./model.js";
import { startRpc, previewRpc, type Model, type Job } from "../shared/studio.js";

const model: Model = {
  operation: "image",
  connectionId: "connection-a",
  source: "Studio",
  route: "direct",
  model: "org/gallery/v3",
  name: "Gallery",
  verified: false,
};
const draft = {
  ...draftFor("image"),
  modelKey: routeKey(model),
  prompt: "Маяк",
  variants: 3,
  size: "1024x1024",
};
const inputs = () => buildInputs("D:/project", "Побережье", draft, model, "batch");
describe("studio project and route binding", () => {
  it("binds independent variants to a stable id for retry without changing the route", () => {
    const variants = inputs();
    expect(variants.map((v) => v.requestId)).toEqual(["batch-1", "batch-2", "batch-3"]);
    expect(variants).toEqual(inputs());
    expect(startRpc.input.parse(variants[0])).toMatchObject({
      project: "D:/project",
      session: "Побережье",
      model: model.model,
      route: model.route,
      size: "1024x1024",
    });
  });
  it("refuses a switch to an identically named model on another route", () => {
    expect(() =>
      buildInputs("D:/project", "A", draft, { ...model, route: "paid" }, "test"),
    ).toThrow();
    expect(() =>
      buildInputs("D:/project", "A", draft, { ...model, connectionId: "other" }, "test"),
    ).toThrow();
  });
  it.each(["../outside", "C:\\other", "/tmp/x", "art/..\\other", "\\\\host\\file"])(
    "rejects non-project input %s",
    (path) => expect(isRelative(path)).toBe(false),
  );
  it("replays edits from a relative source, excluding fields of unrelated operations", () => {
    const edit: Model = { ...model, operation: "image-edit" };
    const [input] = buildInputs(
      "D:/project",
      "A",
      {
        ...draft,
        operation: "image-edit",
        modelKey: routeKey(edit),
        inputPath: "images/one.webp",
        voice: "ignore",
      },
      edit,
      "edit",
    );
    const job: Job = {
      ...input,
      source: model.source,
      status: "completed",
      id: "one",
      createdAt: "now",
      updatedAt: "now",
      files: ["images/edit.webp"],
    };
    expect(input).not.toHaveProperty("voice");
    expect(draftFor(job.operation, job)).toMatchObject({
      modelKey: routeKey(edit),
      inputPath: "images/one.webp",
      prompt: "Маяк",
      size: "1024x1024",
    });
  });
  it("does not multiply short operations or forward stale image parameters", () => {
    const embedding: Model = { ...model, operation: "embedding" };
    const requests = buildInputs(
      "D:/project",
      "A",
      {
        ...draft,
        operation: "embedding",
        modelKey: routeKey(embedding),
        inputPath: "images/private.png",
      },
      embedding,
      "embed",
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]).not.toHaveProperty("size");
    expect(requests[0]).not.toHaveProperty("inputPath");
  });
  it("only accepts inline image previews", () => {
    for (const dataUrl of ["https://example.test/x", "data:image/svg+xml;base64,abc"])
      expect(previewRpc.output.safeParse({ dataUrl }).success).toBe(false);
    expect(previewRpc.output.safeParse({ dataUrl: "data:image/png;base64,abc" }).success).toBe(
      true,
    );
  });
});

it("passes decision choices and rejects duplicates", () => {
  const target: Model = { ...model, operation: "decision" };
  const form = {
    ...draft,
    operation: target.operation,
    modelKey: routeKey(target),
    items: "да\nнет",
  };
  expect(buildInputs("/root", "A", form, target, "batch")[0].items).toEqual(["да", "нет"]);
  expect(() => buildInputs("/root", "A", { ...form, items: "да\nда" }, target, "batch")).toThrow();
});
