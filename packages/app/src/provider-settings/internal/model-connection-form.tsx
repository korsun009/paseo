import Network from "lucide-react-native/icons/network";
import Route from "lucide-react-native/icons/route";
import { useState, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { withUnistyles } from "react-native-unistyles";
import { SettingsCard, SettingsRow, SettingsSelect, SettingsSwitch } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { Field, FormTextInput } from "@/components/ui/form-field";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { confirmDialog } from "@/utils/confirm-dialog";
import { ModelConnectionCatalog } from "./model-connection-catalog";
import {
  brands,
  protocols,
  connectionInput,
  openConnection,
  selectKind,
  validAddress,
  type Connection,
  type Kind,
  type Draft,
  type Command,
} from "./model-connections";

const ThemedRoute = withUnistyles(Route);
const ThemedNetwork = withUnistyles(Network);
const foreground = (theme: Theme) => ({ color: theme.colors.foreground });
export function ModelIcon({ kind }: { kind?: Kind }) {
  const Icon = kind === "omniroute" ? ThemedRoute : ThemedNetwork;
  return <Icon size={ICON_SIZE.md} uniProps={foreground} />;
}
const kinds: Kind[] = ["omniroute", "openai", "anthropic"];
const kindOptions = kinds.map((value) => ({ value, label: brands[value] }));
const apiOptions = [
  { value: "responses", label: protocols.responses },
  { value: "chat", label: protocols.chat },
] as const;

export function ModelConnectionForm({
  entry,
  busy,
  run,
  error,
}: {
  entry: Connection | string;
  busy: boolean;
  run: (...command: Command) => Promise<Connection | undefined>;
  error: string | null;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(() => openConnection(entry));
  const { original, kind, baseUrl } = draft;
  const input = connectionInput(draft);
  const update = useCallback(
    (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch })),
    [],
  );
  const icon = useMemo(() => <ModelIcon kind={kind} />, [kind]);
  const changeKind = useCallback(
    (next: Kind) => setDraft((current) => selectKind(current, next)),
    [],
  );
  const changeApi = useCallback(
    (api: Connection["api"]) => update({ api, catalog: undefined }),
    [update],
  );
  const selectionNeedsPreview = !draft.manual && draft.selectedIds !== undefined && !draft.catalog;
  const save = useCallback(() => {
    if (input) run("save", input);
  }, [input, run]);
  const preview = useCallback(async () => {
    if (!input) return;
    const result = await run("preview", input);
    if (result?.catalog) update({ catalog: result.catalog });
  }, [input, run, update]);
  const changeManual = useCallback((manual: boolean) => update({ manual }), [update]);
  const selectModels = useCallback(
    (selectedIds: string[] | undefined) => update({ selectedIds }),
    [update],
  );
  const changeModels = useCallback((models: string) => update({ models }), [update]);
  const changeLabel = useCallback((label: string) => update({ label }), [update]);
  const changeBaseUrl = useCallback(
    (value: string) => update({ baseUrl: value, catalog: undefined }),
    [update],
  );
  const changeApiKey = useCallback(
    (apiKey: string) => update({ apiKey, catalog: undefined }),
    [update],
  );
  const keepKey = original?.baseUrl === baseUrl.trim() && original.kind === kind;
  const remove = useCallback(async () => {
    if (!original) return;
    if (
      await confirmDialog({
        title: t("settings.providers.remove.confirmTitle", { name: original.label }),
        message: t("modelConnections.confirm"),
        confirmLabel: t("settings.providers.remove.confirm"),
        cancelLabel: t("common.actions.cancel"),
        destructive: true,
      })
    )
      run("remove", { id: original.id });
  }, [original, run, t]);
  return (
    <>
      <SettingsCard>
        <SettingsSelect
          label={t("modelConnections.title")}
          leading={icon}
          value={kind}
          options={kindOptions}
          onValueChange={changeKind}
          disabled={busy}
        />
        {kind === "anthropic" ? (
          <SettingsRow label="API" hint="Messages · Pi" />
        ) : (
          <SettingsSelect
            label="API"
            hint={draft.api === "chat" ? "Pi" : t("modelConnections.compatibility")}
            value={draft.api}
            options={[...apiOptions]}
            onValueChange={changeApi}
            disabled={busy}
          />
        )}
      </SettingsCard>
      <Field label={t("modelConnections.name")}>
        <FormTextInput
          testID="model-label"
          accessibilityLabel={t("modelConnections.name")}
          initialValue={draft.label}
          placeholder={brands[kind]}
          onChangeText={changeLabel}
          editable={!busy}
        />
      </Field>
      <Field
        label={t("modelConnections.address")}
        hint={t("modelConnections.addressHint")}
        error={baseUrl && !validAddress(baseUrl) ? t("modelConnections.addressHint") : null}
      >
        <FormTextInput
          testID="model-url"
          accessibilityLabel={t("modelConnections.address")}
          initialValue={baseUrl}
          resetKey={kind}
          placeholder={kind === "anthropic" ? "https://…/anthropic/v1" : "https://…/v1"}
          onChangeText={changeBaseUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          editable={!busy}
        />
      </Field>
      <Field
        label={t("modelConnections.key")}
        hint={keepKey ? t("modelConnections.keep") : undefined}
      >
        <FormTextInput
          testID="model-key"
          accessibilityLabel={t("modelConnections.key")}
          resetKey={kind}
          secureTextEntry
          autoComplete="off"
          autoCorrect={false}
          autoCapitalize="none"
          onChangeText={changeApiKey}
          editable={!busy}
        />
      </Field>
      <SettingsCard>
        <SettingsSwitch
          label={t("modelConnections.manual")}
          value={draft.manual}
          onValueChange={changeManual}
          disabled={busy}
        />
      </SettingsCard>
      {draft.manual ? (
        <Field
          label={t("modelConnections.models")}
          hint={t("modelConnections.manualHint")}
          error={error}
        >
          <FormTextInput
            testID="model-ids"
            accessibilityLabel={t("modelConnections.models")}
            initialValue={draft.models}
            resetKey={kind}
            multiline
            numberOfLines={2}
            autoCapitalize="none"
            autoCorrect={false}
            monospace
            onChangeText={changeModels}
            editable={!busy}
          />
        </Field>
      ) : (
        <>
          <Field
            label={t("settings.providers.models.title")}
            error={error}
            hint={
              !draft.catalog
                ? t(
                    selectionNeedsPreview
                      ? "modelConnections.verify"
                      : "modelConnections.discovery",
                  )
                : undefined
            }
          >
            <Button
              testID="model-preview"
              variant="outline"
              onPress={preview}
              disabled={!input || busy}
            >
              {draft.catalog
                ? t("settings.providers.diagnostic.refresh")
                : t("modelConnections.preview")}
            </Button>
          </Field>
          {draft.catalog ? (
            <ModelConnectionCatalog
              catalog={draft.catalog}
              selectedIds={draft.selectedIds}
              onChange={selectModels}
              busy={busy}
            />
          ) : null}
        </>
      )}
      <Button testID="model-save" disabled={!input || busy || selectionNeedsPreview} onPress={save}>
        {t("common.actions.save")}
      </Button>
      {original ? (
        <Button testID="model-remove" disabled={busy} variant="destructive" onPress={remove}>
          {t("settings.providers.remove.confirm")}
        </Button>
      ) : null}
    </>
  );
}
