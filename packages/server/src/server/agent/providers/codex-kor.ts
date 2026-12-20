import { createHash } from "node:crypto";
import { getKorModels, type KorModel as Model } from "../kor-models.js";
import type { AgentModelDefinition } from "../agent-sdk-types.js";

function routeFingerprint(model: Model): string {
  return createHash("sha256")
    .update(JSON.stringify([selectionId(model), model.baseUrl, model.apiKey, model.contextWindow]))
    .digest("hex");
}

function providerId(model: Model): string {
  return "kor:" + encodeURIComponent(model.connectionId);
}

function selectionId(model: Model): string {
  return providerId(model) + "/" + model.id;
}

export function codexKorCatalog(): AgentModelDefinition[] {
  return getKorModels()
    .filter((model) => model.api === "openai-responses")
    .map((model) => ({
      provider: "codex",
      id: selectionId(model),
      label: model.name + " · " + model.label,
      description: model.id,
      isDefault: false,
      contextWindowMaxTokens: model.contextWindow,
    }));
}

export function checkCodexModelChange(previous: unknown, next: unknown): void {
  if (
    previous !== next &&
    [previous, next].some((id) => typeof id === "string" && id.startsWith("kor:"))
  ) {
    throw new Error("Open a new chat to change the Codex model or connection for this thread.");
  }
}

// Codex binds the provider and its credential at thread creation. Keep only a
// fingerprint between requests so a removed or rotated credential stops new turns.
export class CodexKorRoute {
  private fingerprint?: string;

  resolve(id: string | null | undefined): Model | undefined {
    if (!id?.startsWith("kor:")) return undefined;
    const model = getKorModels().find(
      (entry) => entry.api === "openai-responses" && selectionId(entry) === id,
    );
    if (!model) throw new Error("This Codex Responses model is unavailable. Check the connection.");
    if (this.fingerprint && this.fingerprint !== routeFingerprint(model)) {
      throw new Error("The Codex connection changed. Reopen this chat to reconnect.");
    }
    return model;
  }

  bind(model: Model) {
    this.fingerprint = routeFingerprint(model);
    const provider = providerId(model);
    return {
      model_provider: provider,
      model_providers: {
        [provider]: {
          name: model.label,
          base_url: model.baseUrl,
          wire_api: "responses",
          requires_openai_auth: false,
          ...(model.apiKey ? { experimental_bearer_token: model.apiKey } : {}),
        },
      },
      ...(model.contextWindow ? { model_context_window: model.contextWindow } : {}),
    };
  }
}
