import type { BuiltinFilePanelProps } from "./panels";
import { PreviewDownload } from "./preview-download";

export function MediaPanel(props: BuiltinFilePanelProps) {
  return <PreviewDownload {...props} />;
}
