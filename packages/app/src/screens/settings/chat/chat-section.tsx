import { useCallback, useMemo } from "react";
import { View } from "react-native";
import { useTranslation } from "react-i18next";
import {
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@/components/settings";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isNative } from "@/constants/platform";
import { useAppSettings, type ChatDisplay } from "@/hooks/use-settings";

const CHAT_DISPLAYS: readonly ChatDisplay[] = ["full", "collapseToolCalls", "collapseTurns"];

export function ChatSection() {
  const { t } = useTranslation();
  const { settings, updateSettings } = useAppSettings();
  const compact = useIsCompactFormFactor();

  const chatDisplayOptions = useMemo(
    () =>
      CHAT_DISPLAYS.map((value) => ({
        value,
        label: t(`settings.general.chatDisplay.options.${value}`),
      })),
    [t],
  );

  const changeChatDisplay = useCallback(
    (chatDisplay: ChatDisplay) => void updateSettings({ chatDisplay }),
    [updateSettings],
  );
  const changeAutoExpandReasoning = useCallback(
    (autoExpandReasoning: boolean) => void updateSettings({ autoExpandReasoning }),
    [updateSettings],
  );
  const changeArtifactsEnabled = useCallback(
    (artifactsEnabled: boolean) => void updateSettings({ artifactsEnabled }),
    [updateSettings],
  );
  const changeLiveArtifactsEnabled = useCallback(
    (liveArtifactsEnabled: boolean) => void updateSettings({ liveArtifactsEnabled }),
    [updateSettings],
  );
  const changeAutoReveal = useCallback(
    (autoRevealArtifactsEnabled: boolean) => void updateSettings({ autoRevealArtifactsEnabled }),
    [updateSettings],
  );
  const changeAnnotationsEnabled = useCallback(
    (annotationsEnabled: boolean) => void updateSettings({ annotationsEnabled }),
    [updateSettings],
  );
  const changeAnnotationScreenshotsEnabled = useCallback(
    (annotationScreenshotsEnabled: boolean) =>
      void updateSettings({ annotationScreenshotsEnabled }),
    [updateSettings],
  );
  const changeChatOutline = useCallback(
    (chatOutlineEnabled: boolean) => void updateSettings({ chatOutlineEnabled }),
    [updateSettings],
  );

  return (
    <View>
      <SettingsSection title={t("settings.appearance.detailLevel.title")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.general.autoExpandReasoning.label")}
            hint={t("settings.general.autoExpandReasoning.description")}
            value={settings.autoExpandReasoning}
            onValueChange={changeAutoExpandReasoning}
          />
          <SettingsSelect
            label={t("settings.general.chatDisplay.label")}
            hint={t("settings.general.chatDisplay.description")}
            value={settings.chatDisplay}
            options={chatDisplayOptions}
            onValueChange={changeChatDisplay}
          />
          {isNative ? null : (
            <SettingsSwitch
              label={t("settings.appearance.chatOutline.title")}
              hint={t("settings.appearance.chatOutline.description")}
              value={settings.chatOutlineEnabled}
              onValueChange={changeChatOutline}
            />
          )}
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title={t("settings.appearance.artifacts.title")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("settings.appearance.artifacts.artifactsEnabled")}
            value={settings.artifactsEnabled}
            onValueChange={changeArtifactsEnabled}
          />
          {settings.artifactsEnabled ? (
            <SettingsSwitch
              label={t("settings.appearance.artifacts.liveArtifactsEnabled")}
              value={settings.liveArtifactsEnabled}
              onValueChange={changeLiveArtifactsEnabled}
            />
          ) : null}
          {settings.artifactsEnabled && settings.liveArtifactsEnabled ? (
            <SettingsSwitch
              label={
                compact
                  ? t("settings.appearance.artifacts.autoRevealCompact")
                  : t("settings.appearance.artifacts.autoRevealArtifactsEnabled")
              }
              value={settings.autoRevealArtifactsEnabled}
              onValueChange={changeAutoReveal}
            />
          ) : null}
          <SettingsSwitch
            label={t("settings.appearance.artifacts.annotationsEnabled")}
            value={settings.annotationsEnabled}
            onValueChange={changeAnnotationsEnabled}
          />
          <SettingsSwitch
            label={t("settings.appearance.artifacts.annotationScreenshotsEnabled")}
            value={settings.annotationScreenshotsEnabled}
            onValueChange={changeAnnotationScreenshotsEnabled}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}
