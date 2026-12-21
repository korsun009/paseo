import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const operation = z.enum([
  "image",
  "image-edit",
  "video",
  "music",
  "3d",
  "speech",
  "transcription",
  "embedding",
  "rerank",
  "decision",
  "vision",
  "ocr",
  "search",
]);
export type Operation = z.infer<typeof operation>;
const route = z.object({
  connectionId: z.string().min(1),
  model: z.string().min(1),
  route: z.string().min(1),
  operation,
});
const model = route.extend({
  source: z.string(),
  name: z.string(),
  verified: z.boolean(),
  detail: z.string().optional(),
  price: z.string().optional(),
});
export type Model = z.infer<typeof model>;
const scope = z.object({ project: z.string().min(1), session: z.string().trim().min(1).max(100) });
const input = route.extend({
  ...scope.shape,
  prompt: z.string(),
  inputPath: z.string().optional(),
  voice: z.string().optional(),
  size: z.string().optional(),
  items: z.array(z.string()).optional(),
  requestId: z.string().regex(/^[A-Za-z0-9-]+$/),
});
export type Input = z.infer<typeof input>;
const job = input.extend({
  id: z.string(),
  source: z.string(),
  status: z.enum(["running", "completed", "failed", "cancelled", "interrupted"]),
  createdAt: z.string(),
  updatedAt: z.string(),
  files: z.array(z.string()),
  error: z.string().optional(),
  text: z.string().optional(),
  progress: z.number().optional(),
});
export type Job = z.infer<typeof job>;
const target = scope.extend({ id: z.string().min(1) });
export const modelsRpc = defineRpc({
  name: "models",
  input: z.object({ operation, query: z.string(), offset: z.number().int().nonnegative() }),
  output: z.object({ models: z.array(model), total: z.number() }),
});
export const historyRpc = defineRpc({
  name: "history",
  input: scope.pick({ project: true }),
  output: z.array(job),
});
export const startRpc = defineRpc({ name: "start", input, output: job });
export const cancelRpc = defineRpc({ name: "cancel", input: target, output: job });
export const previewRpc = defineRpc({
  name: "preview",
  input: target.extend({ index: z.number().int().nonnegative() }),
  output: z.object({ dataUrl: z.string().regex(/^data:image\/(?:png|jpeg|webp|gif);base64,/i) }),
});

export const detailRpc = defineRpc({ name: "detail", input: target, output: job });
