import { useMemo } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";
import { previewDocument, type HtmlPreviewProps } from "./static-html";

const iframeStyle = {
  flex: 1,
  minHeight: 0,
  width: "100%",
  border: "none",
  backgroundColor: "white",
} as const;

export function FileHtmlPreview({ html, testID, trusted = false }: HtmlPreviewProps) {
  const { t } = useTranslation();
  const document = useMemo(() => previewDocument(html, trusted), [html, trusted]);
  // Keep fragment navigation for small interactive pages. Electron limits data:
  // navigations to 2 MiB. srcDoc avoids encoding large pages into the URL.
  const source = useMemo(() => {
    if (!trusted || document.length > 200_000) return { srcDoc: document };
    return { src: `data:text/html;charset=utf-8,${encodeURIComponent(document)}` };
  }, [document, trusted]);
  if (!document) return <Text>{t("panels.file.tooLargeToDisplay")}</Text>;
  return (
    <iframe
      key={document}
      data-testid={testID}
      title={t("panels.file.filePanels.builtin.html")}
      {...source}
      sandbox={trusted ? "allow-scripts" : ""}
      referrerPolicy="no-referrer"
      style={iframeStyle}
    />
  );
}
