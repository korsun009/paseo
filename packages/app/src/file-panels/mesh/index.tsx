import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { styles } from "./styles";
import { useAppSettings } from "@/hooks/use-settings";
import { formatFileSize } from "@/utils/format-file-size";
import type { BuiltinFilePanelProps } from "../panels";
import { PreviewDownload } from "../preview-download";
import { Preview } from "./preview";

export function MeshPanel(props: BuiltinFilePanelProps) {
  const { t } = useTranslation();
  const { file } = props;
  const { settings } = useAppSettings();
  const enabled = settings.artifactsEnabled && ["stl", "glb", "gltf"].includes(file.extension);
  return (
    <View style={styles.container}>
      <View style={styles.bar}>
        <Text style={styles.filename} numberOfLines={1}>
          {file.name}
        </Text>
        <Text style={styles.size}>{formatFileSize(file.size)}</Text>
        <PreviewDownload {...props} />
      </View>
      <View style={styles.container}>
        {enabled ? (
          <Preview file={file} live={settings.liveArtifactsEnabled} />
        ) : (
          <Text style={styles.notice}>{t("panels.file.binaryPreviewUnavailable")}</Text>
        )}
      </View>
    </View>
  );
}
