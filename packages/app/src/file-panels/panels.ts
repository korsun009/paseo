import { useMemo } from "react";
import type { PluginFilePanelProps } from "@getpaseo/plugin/client";
import { useInstalledPlugins } from "@/plugins/registry";
import { isWeb } from "@/constants/platform";
import { useAppSettings } from "@/hooks/use-settings";
import { hostFilePanels, type FilePanel } from "./catalog";
export type { FilePanel, PluginFilePanel } from "./catalog";

/** Props shared by built-in file panels; excludes plugin-owned capabilities such as `openScreen`. */
export type BuiltinFilePanelProps = Omit<PluginFilePanelProps, "openScreen">;

function available(panel: FilePanel, enabled: boolean) {
  if (panel.id === "builtin:media" || panel.id === "builtin:mesh") return enabled && isWeb;
  if (
    panel.id === "builtin:data" ||
    panel.id === "builtin:mermaid" ||
    panel.id === "builtin:archive"
  )
    return enabled;
  return true;
}

export function useFilePanels(serverId: string): readonly FilePanel[] {
  const plugins = useInstalledPlugins();
  const {
    settings: { artifactsEnabled },
  } = useAppSettings();
  return useMemo(
    () =>
      hostFilePanels(plugins.filter((plugin) => plugin.serverId === serverId)).filter((panel) =>
        available(panel, artifactsEnabled),
      ),
    [plugins, serverId, artifactsEnabled],
  );
}

/** Every host's panels; a plugin installed on several hosts contributes its panels once per host. */
export function useAllHostsFilePanels(): readonly FilePanel[] {
  const plugins = useInstalledPlugins();
  const {
    settings: { artifactsEnabled },
  } = useAppSettings();
  return useMemo(
    () => hostFilePanels(plugins).filter((panel) => available(panel, artifactsEnabled)),
    [plugins, artifactsEnabled],
  );
}
