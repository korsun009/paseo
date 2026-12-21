import { createHash } from "node:crypto";
import type { AgentModelDefinition } from "../agent-sdk-types.js";
import { getKorModels } from "../kor-models.js";
import { PaseoToolInputError } from "./types.js";

function isConnectionModel(id: string) {
  return /^kor[:-][^/]+\//.test(id);
}

// Keep only public fields. A selector survives catalog reordering and renaming,
// but cannot silently move to another engine or connection.
function routesFor(provider: string) {
  if (provider !== "codex" && provider !== "pi") return [];
  return getKorModels()
    .filter((model) => provider === "pi" || model.api === "openai-responses")
    .map((model) => {
      const prefix = provider === "pi" ? "kor-" : "kor:";
      const id = prefix + model.connectionId + "/" + model.id;
      const key = createHash("sha256")
        .update(provider + "/" + id)
        .digest("hex")
        .slice(0, 12);
      return { id, raw: model.id, source: model.label, selector: "kor@" + key };
    });
}

export function resolveToolModel(provider: string, model: string): string {
  if (!model.startsWith("kor@") && !isConnectionModel(model)) return model;
  const matches = routesFor(provider).filter(
    (route) => model === route.id || model === route.selector || model === "kor@/" + route.raw,
  );
  if (matches.length !== 1) {
    const reason = matches.length > 1 ? "ambiguous" : "unavailable";
    throw new PaseoToolInputError(
      "Model is " + reason + " for " + provider + ". Use list_models and copy one target.",
    );
  }
  return matches[0].id;
}

export function listToolModels(
  provider: string,
  models: AgentModelDefinition[],
  options: { query?: string; limit?: number; offset?: number },
) {
  const routes = new Map(routesFor(provider).map((route) => [route.id, route]));
  const terms = options.query?.toLowerCase().split(/\s+/) ?? [];
  const matches = [];
  for (const model of models) {
    const route = routes.get(model.id);
    if (!route && isConnectionModel(model.id)) continue;
    const target = provider + "/" + (route?.selector ?? model.id);
    const text = [model.id, model.label, route?.source, target].join(" ").toLowerCase();
    if (!terms.every((term) => text.includes(term))) continue;
    if (route) {
      matches.push({
        provider,
        id: model.id,
        label: model.label,
        source: route.source,
        target,
        contextWindowMaxTokens: model.contextWindowMaxTokens,
        thinkingOptions: model.thinkingOptions,
      });
    } else {
      matches.push({ ...model, target });
    }
  }
  const offset = options.offset ?? 0;
  const end = offset + (options.limit ?? 20);
  return {
    provider,
    models: matches.slice(offset, end),
    total: matches.length,
    ...(end < matches.length ? { nextOffset: end } : {}),
  };
}
