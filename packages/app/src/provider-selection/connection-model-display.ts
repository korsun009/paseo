import type { AgentModelDefinition } from "@getpaseo/protocol/agent-types";

/** Strip only the host connection namespace. Paths below it belong to the upstream model. */
export function connectionModelPath(provider: string, id: string): string | undefined {
  if (provider !== "pi" && provider !== "codex") return;
  const prefix = provider === "pi" ? "kor-model-" : "kor:model-";
  if (!id.startsWith(prefix)) return;
  const slash = id.indexOf("/");
  if (slash <= prefix.length) return;
  return id.slice(slash + 1) || undefined;
}

export function connectionModelDisplay(
  model: Pick<AgentModelDefinition, "provider" | "id" | "label">,
) {
  const path = connectionModelPath(model.provider, model.id);
  if (!path) return;
  const separator = model.label.lastIndexOf(" · ");
  const source = separator === -1 ? "" : model.label.slice(separator + 3).trim();
  const title = (separator === -1 ? model.label : model.label.slice(0, separator)).trim();
  const slash = path.lastIndexOf("/");
  const namespace = slash === -1 ? "" : path.slice(0, slash);
  const rawName =
    namespace && title.startsWith(namespace + "/") ? title.slice(namespace.length + 1) : title;
  const name =
    !rawName || rawName === path || rawName === model.id ? path.slice(slash + 1) || path : rawName;
  const parts = [namespace, source].filter((part) => part && part !== name);
  return {
    path,
    name,
    label: source && source !== name ? name + " · " + source : name,
    description: [...new Set(parts)].join(" · "),
  };
}
