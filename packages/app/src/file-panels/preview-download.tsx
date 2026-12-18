import { useWorkspace } from "@getpaseo/plugin/client";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { resolveFilePreviewReadTarget } from "@/file-explorer/preview-target";
import { useFileDownload } from "@/hooks/use-file-download";
import { useStableEvent } from "@/hooks/use-stable-event";
import type { BuiltinFilePanelProps } from "./panels";

export function PreviewDownload({ host, workspaceId, params, file }: BuiltinFilePanelProps) {
  const { t } = useTranslation();
  const root = useWorkspace(workspaceId, (workspace) => workspace.directory) ?? "";
  const target = resolveFilePreviewReadTarget({ workspaceRoot: root, path: params.path });
  const download = useFileDownload({
    serverId: host.id,
    workspaceId,
    workspaceRoot: target?.cwd ?? root,
  });
  const handleDownload = useStableEvent(() => {
    if (target) download({ fileName: file.name, path: target.path });
  });
  if (!target) return null;
  return (
    <Button size="sm" variant="outline" onPress={handleDownload}>
      {t("workspace.fileActions.download")}
    </Button>
  );
}
