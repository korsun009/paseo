import type { PluginFilePanelContribution, InstalledPlugin } from "@/plugins/types";
import type { FilePanelCandidate } from "./resolve";

const renderingPanels = [
  {
    id: "builtin:markdown",
    builtin: true,
    files: { extensions: ["md", "markdown"] },
    fileKind: "text",
  },
  {
    id: "builtin:html",
    builtin: true,
    files: { extensions: ["html", "htm"] },
    fileKind: "text",
  },
  {
    id: "builtin:image",
    builtin: true,
    files: { extensions: ["png", "jpg", "jpeg", "gif", "webp", "svg"] },
    fileKind: "image",
  },
  {
    id: "builtin:mesh",
    builtin: true,
    files: { extensions: ["stl", "glb", "gltf"] },
    fileKind: "binary",
  },
  {
    id: "builtin:mesh",
    builtin: true,
    files: { extensions: ["stl", "gltf"] },
    fileKind: "text",
  },
  {
    id: "builtin:archive",
    builtin: true,
    files: { extensions: ["zip", "docx", "xlsx", "pptx", "7z"] },
    fileKind: "binary",
  },
  {
    id: "builtin:mermaid",
    builtin: true,
    files: { extensions: ["mermaid", "mmd"] },
    fileKind: "text",
  },
  {
    id: "builtin:media",
    builtin: true,
    files: { extensions: ["pdf", "mp3", "wav", "ogg", "oga", "flac", "m4a", "mp4", "webm", "ogv"] },
    fileKind: "binary",
  },
  {
    id: "builtin:data",
    builtin: true,
    files: { extensions: ["csv", "tsv", "json", "jsonl", "ndjson"] },
    fileKind: "text",
  },
] as const satisfies readonly FilePanelCandidate[];

/**
 * Paseo's editor, the floor for text files: every text file no other built-in claims has it, so a
 * text file always opens with some panel. A built-in that claims a file owns its source view.
 */
export const sourceFilePanel = {
  id: "builtin:source",
  builtin: true,
  files: "all",
  fileKind: "text",
} as const satisfies FilePanelCandidate;

export type RenderingFilePanel = (typeof renderingPanels)[number];
export type SourceFilePanel = typeof sourceFilePanel;

/**
 * Every panel a host offers, in resolver order: the built-ins that render a file, then plugin
 * panels, then Source. Source is last so a plugin panel is the default over it.
 */
export function filePanelCatalog<Plugin extends FilePanelCandidate>(
  pluginPanels: readonly Plugin[],
): readonly (RenderingFilePanel | Plugin | SourceFilePanel)[] {
  return [...renderingPanels, ...pluginPanels, sourceFilePanel];
}

export interface PluginFilePanel {
  id: string;
  builtin: false;
  files: PluginFilePanelContribution["files"];
  plugin: InstalledPlugin;
  contribution: PluginFilePanelContribution;
}
export type FilePanel = RenderingFilePanel | PluginFilePanel | SourceFilePanel;

export function isPanelEnabled(panel: FilePanel, artifacts: boolean) {
  if (artifacts || !panel.builtin) return true;
  return (
    panel.id === "builtin:markdown" ||
    panel.id === "builtin:html" ||
    panel.id === "builtin:image" ||
    panel.id === "builtin:source"
  );
}

export function hostFilePanels(plugins: readonly InstalledPlugin[]): readonly FilePanel[] {
  return filePanelCatalog<PluginFilePanel>(
    plugins.flatMap((plugin) =>
      plugin.filePanels.map((contribution) => ({
        id: `plugin:${plugin.id}/${contribution.id}`,
        builtin: false,
        files: contribution.files,
        plugin,
        contribution,
      })),
    ),
  );
}
