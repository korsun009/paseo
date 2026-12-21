import type { PluginClientContext } from "@getpaseo/plugin/client";
import { StudioPanel } from "./client/panel.js";

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: "studio",
    title: "Нейростудия",
    icon: "Aperture",
    locations: ["workspace", "explorer"],
    Component: StudioPanel,
  });
  client.addCommandCenterItem({
    id: "open-studio",
    title: "Открыть нейростудию",
    icon: "Aperture",
    context: "workspace",
    onSelect({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "studio" });
    },
  });
  return () => {};
}
