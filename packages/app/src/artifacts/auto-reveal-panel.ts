import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { NearBottom } from "@/agent-stream/near-bottom";
import type { StreamPresentation } from "@/agent-stream/presentation";
import { hostFilePanels } from "@/file-panels/catalog";
import type { AgentScreenAgent } from "@/hooks/use-agent-screen-state-machine";
import { useAppActivelyVisible } from "@/hooks/use-app-visible";
import { useAppSettings } from "@/hooks/use-settings";
import { useEnclosingPaneFocus } from "@/panels/pane-context";
import { pluginRegistry } from "@/plugins/registry";
import { useSessionStore } from "@/stores/session-store";
import { selectWorkspaceDirectory } from "@/stores/session-store-hooks/selectors";
import {
  collectAllPanes,
  collectAllTabs,
  resolveExplorerSidebarPaneId,
  useWorkspaceLayoutStore,
} from "@/stores/workspace-layout-store";
import type { TurnPresentation } from "@/timeline/turn-liveness";
import { createWorkspaceFileTabTarget, isWorkspaceRootPath } from "@/workspace/file-open";
import type { WorkspaceRef } from "@/workspace/ref";
import { createArtifactAutoReveal, hasPassiveViewer, idleArtifactDestination } from "./auto-reveal";
import { relativeArtifactPath, type Artifact } from "./model";

function revealBesideChat(
  workspace: WorkspaceRef,
  agentId: string,
  file: Artifact,
  associations: Readonly<Record<string, string>>,
) {
  const { serverId, key } = workspace;
  const { path } = file;
  if (pluginRegistry.getCatalogStatus(serverId) !== "ready") return;
  const panels = hostFilePanels(
    pluginRegistry.getSnapshot().filter((p) => p.serverId === serverId),
  );
  if (!hasPassiveViewer(file, panels, associations)) return;

  const store = useWorkspaceLayoutStore.getState();
  const layout = store.layoutByWorkspace[key];
  if (
    !layout ||
    store.layoutMode !== "split-panes" ||
    store.sheetsByWorkspace[key]?.length ||
    store.focusRestorationByWorkspace[key] ||
    store.pendingOpenByWorkspace[key]
  )
    return;
  const explorer = resolveExplorerSidebarPaneId(
    layout,
    store.explorerSidebarPaneIdByWorkspace[key],
  );
  if (
    !idleArtifactDestination({
      panes: collectAllPanes(layout.root).filter((pane) => pane.id !== explorer),
      tabs: collectAllTabs(layout.root),
      focusedPaneId: layout.focusedPaneId,
      sidePaneId: store.sidePaneIdByWorkspace[key],
      agentId,
      path,
    })
  )
    return;

  // Background replaces the sole new-tab placeholder without issuing a focus request.
  const paneId = store.ensureSidePane(key, { focus: false });
  if (!paneId) return;
  store.openTab({
    workspaceKey: key,
    target: createWorkspaceFileTabTarget({ path }),
    intent: "background",
    placement: { mode: "prefer", paneId },
  });
}

interface AutoRevealInput {
  workspace?: WorkspaceRef;
  workspaceRoot: string;
  agentId: string;
  serverId: string;
  status: AgentScreenAgent["status"];
  isActive: boolean;
  readOnly: boolean;
  isMobile: boolean;
  isTimelineDetached: boolean;
  isAuthoritativeHistoryReady: boolean;
  isInitialHistoryLoading?: boolean;
  pendingPermissions: number;
  nearBottom: NearBottom;
  turn: TurnPresentation;
  presentation: StreamPresentation;
  epoch: string | null;
  rewind: number | null;
}

function isEligibleChat(input: AutoRevealInput): boolean {
  return (
    input.isActive &&
    !input.readOnly &&
    !input.isTimelineDetached &&
    input.isAuthoritativeHistoryReady &&
    !input.isInitialHistoryLoading &&
    input.pendingPermissions === 0 &&
    input.status !== "error" &&
    input.status !== "closed" &&
    input.workspace?.serverId === input.serverId
  );
}

export function useArtifactAutoReveal(input: AutoRevealInput) {
  const { workspace, workspaceRoot, agentId, nearBottom, turn, presentation, epoch, rewind } =
    input;
  const { settings, isLoading, error } = useAppSettings();
  const focus = useEnclosingPaneFocus();
  const visible = useAppActivelyVisible();
  const enabled =
    visible &&
    isEligibleChat(input) &&
    focus?.isInteractive &&
    !isLoading &&
    !error &&
    settings.artifactsEnabled &&
    settings.liveArtifactsEnabled &&
    settings.autoRevealArtifactsEnabled;
  const { isMobile } = input;
  const [snapshot, setSnapshot] = useState<{
    path: string;
    sourceId: string;
    dismiss: () => void;
  } | null>(null);
  const observer = useRef<ReturnType<typeof createArtifactAutoReveal> | null>(null);

  // A frozen workspace can miss the whole end of a turn. Invalidate before it resumes.
  useLayoutEffect(() => {
    setSnapshot(null);
    observer.current = createArtifactAutoReveal();
    return () => {
      observer.current = null;
    };
  }, [workspace, workspaceRoot, agentId, epoch, rewind, isMobile]);

  useEffect(() => {
    if (!workspace) return;
    const file = observer.current?.({
      compact: isMobile,
      eligible: Boolean(enabled && !turn.isCancelling && nearBottom.get()),
      isActive: turn.isActive,
      turnId: turn.turnId,
      tail: presentation.tail,
      head: presentation.head,
    });
    if (file && isMobile) {
      setSnapshot({ path: file.path, sourceId: file.sourceId, dismiss: () => setSnapshot(null) });
      return;
    }
    if (
      !file ||
      file.path.trim() !== file.path ||
      relativeArtifactPath(file.path, workspaceRoot) !== file.path
    )
      return;
    const directory = selectWorkspaceDirectory(
      useSessionStore.getState(),
      workspace.serverId,
      workspace.workspaceId,
    );
    if (!directory || !isWorkspaceRootPath({ path: directory, workspaceRoot })) return;
    revealBesideChat(workspace, agentId, file, settings.filePanelAssociations);
  }, [
    workspace,
    workspaceRoot,
    agentId,
    enabled,
    nearBottom,
    turn,
    presentation,
    settings.filePanelAssociations,
    isMobile,
  ]);
  return isMobile && enabled ? snapshot : null;
}
