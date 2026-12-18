import { useTranslation } from "react-i18next";
import { Text } from "react-native";
import { styles, type PreviewProps } from "./styles";

export function Preview(_props: PreviewProps) {
  const { t } = useTranslation();
  return <Text style={styles.notice}>{t("panels.file.binaryPreviewUnavailable")}</Text>;
}
