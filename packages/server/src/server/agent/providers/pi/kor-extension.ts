import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getKorModels } from "../../kor-models.js";

// Pi 1.10 native providers resolve credentials at request time. Keep credentials
// out of model objects, generated code, argv, Pi history and tool environments.
export async function startKorPiExtension() {
  const models = getKorModels();
  if (!models.length) return;
  const groups = new Map<string, typeof models>();
  for (const model of models) {
    const id = "kor-" + model.connectionId;
    const group = groups.get(id) ?? [];
    group.push(model);
    groups.set(id, group);
  }
  const providers = Array.from(groups, ([id, group]) => ({
    id,
    name: group[0].label,
    models: group.map((m) => ({
      provider: id,
      id: m.id,
      name: m.name + " · " + m.label,
      api: m.api,
      // The Anthropic SDK appends /v1/messages itself.
      baseUrl: m.api === "anthropic-messages" ? m.baseUrl.replace(/\/v1\/?$/, "") : m.baseUrl,
      input: m.vision ? ["text", "image"] : ["text"],
      reasoning: m.reasoning ?? false,
      // Same defaults as Pi 1.10 provider-composer for omitted model fields.
      contextWindow: m.contextWindow ?? 128000,
      maxTokens: m.maxTokens ?? 16384,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })),
  }));
  const token = randomBytes(32).toString("hex");
  const server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST" || req.headers.authorization !== "Bearer " + token) {
      res.writeHead(403).end();
      return;
    }
    const original = groups.get(req.url?.slice(1) ?? "");
    if (original) {
      try {
        const current = getKorModels().filter((m) => m.connectionId === original[0].connectionId);
        // Never send a replacement credential to a stale endpoint or model.
        if (
          original.every((m) =>
            current.some(
              (n) =>
                n.id === m.id &&
                n.api === m.api &&
                n.baseUrl === m.baseUrl &&
                n.apiKey === m.apiKey,
            ),
          )
        ) {
          res.end(JSON.stringify(original[0].apiKey));
          return;
        }
      } catch {
        // Fail closed on settings errors.
      }
    }
    res.writeHead(410).end();
  });
  const dir = await mkdtemp(join(tmpdir(), "paseo-pi-kor-"));
  const path = join(dir, "models.mjs");
  let cleanup: Promise<void> | undefined;
  const close = () => {
    if (cleanup) return cleanup;
    server.close();
    server.closeAllConnections();
    cleanup = rm(dir, { recursive: true, force: true, maxRetries: 3 });
    return cleanup;
  };
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing Pi credential listener");
    await writeFile(
      path,
      `
import { getApiProvider } from "@earendil-works/pi-ai";
export default function(pi) {
  const token = process.env.PASEO_PI_KOR_TOKEN;
  delete process.env.PASEO_PI_KOR_TOKEN;
  if (!token) return;
  for (const { id, name, models } of ${JSON.stringify(providers)}) {
    pi.registerProvider({
      id, name,
      getModels: () => models,
      auth: { apiKey: {
        name: "Paseo",
        check: async () => ({ type: "api_key", source: "Paseo" }),
        async resolve() {
          const result = await fetch("http://127.0.0.1:${address.port}/" + id, {
            method: "POST",
            headers: { authorization: "Bearer " + token },
            redirect: "error",
            signal: AbortSignal.timeout(5000),
          });
          if (!result.ok) throw new Error("Paseo connection changed. Reopen this session.");
          return { auth: { apiKey: await result.json() }, source: "Paseo" };
        },
      } },
      stream: (model, ...args) => getApiProvider(model.api).stream(model, ...args),
      streamSimple: (model, ...args) => getApiProvider(model.api).streamSimple(model, ...args),
    });
  }
}
`,
      { mode: 0o600 },
    );
    return { path, token, close };
  } catch (error) {
    await close();
    throw error;
  }
}
