import { randomUUID } from "expo-crypto";
import PackagePlus from "lucide-react-native/icons/package-plus";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SvgXml } from "react-native-svg";
import { withUnistyles } from "react-native-unistyles";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { rankProviderCatalog } from "@/components/provider-catalog-search";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsDetailRow,
} from "@/components/settings";
import { Button } from "@/components/ui/button";
import {
  useAcpProviderCatalog,
  type AcpProviderCatalogItem,
} from "@/hooks/use-acp-provider-catalog";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { ICON_SIZE, type Theme } from "@/styles/theme";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { ModelIcon, ModelConnectionForm } from "./model-connection-form";
import {
  CatalogUnsupported,
  ConnectionFailure,
  callConnections,
  protocols,
  type Command,
  type Connection,
} from "./model-connections";
import { useProviderConfigActions } from "./provider-config";
import { OVERLAY_SHEET_FRAME, type ProviderSheetFrame } from "./sheet-frame";

const ThemedPackagePlus = withUnistyles(PackagePlus);
const ThemedSvgXml = withUnistyles(SvgXml);
const foregroundColorMapping = (theme: Theme) => ({ color: theme.colors.foreground });

export interface AddProviderSheetProps {
  serverId: string;
  visible: boolean;
  onClose: () => void;
  /** The provider is in config and listed; open its detail. */
  onAdded: (providerId: string) => void;
  frame?: ProviderSheetFrame;
}

/** The catalog of providers not added yet, searchable, each with Add. */
export function AddProviderSheet({
  serverId,
  visible,
  onClose,
  onAdded,
  frame = OVERLAY_SHEET_FRAME,
}: AddProviderSheetProps) {
  const { t } = useTranslation();
  const { entries: catalog } = useAcpProviderCatalog();
  const { entries: providers, refresh } = useProvidersSnapshot(serverId);
  const { add, addingProviderId } = useProviderConfigActions(serverId);
  const [search, setSearch] = useState("");
  // Each opening starts from an empty search; the field clears when this changes.
  const [session, setSession] = useState(0);
  // Read when an add finishes, to tell whether the sheet it started in is still open.
  const sessionRef = useRef(0);
  const client = useHostRuntimeClient(serverId);
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [editor, setEditor] = useState<string | Connection | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const generation = useRef(0);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!client) return;
    const token = ++generation.current;
    setUnavailable(false);
    void callConnections(client, "list", {})
      .then((items) => {
        if (token === generation.current) setConnections(items);
        return items;
      })
      .catch(() => {
        if (token === generation.current) {
          setConnections(null);
          setUnavailable(true);
        }
      });
    const invalidate = () => {
      generation.current++;
    };
    return invalidate;
  }, [client]);
  const leaveEditor = useCallback(() => {
    setEditor(null);
    setFailure(null);
  }, []);
  const endSession = useCallback(() => {
    leaveEditor();
    setSearch("");
    sessionRef.current += 1;
    setSession(sessionRef.current);
  }, [leaveEditor]);
  const handleClose = useCallback(() => {
    if (busy) return;
    endSession();
    onClose();
  }, [busy, endSession, onClose]);

  const run = useCallback(
    async (...command: Command): Promise<Connection | undefined> => {
      if (!client || busy) return;
      const token = ++generation.current;
      setBusy(true);
      setFailure(null);
      try {
        const items = await callConnections(client, ...command);
        if (token !== generation.current) return;
        if (command[0] === "preview") return items[0];
        setConnections(items);
        setUnavailable(false);
        if (command[0] !== "list") {
          void refresh(["pi", "codex"]).catch(() => setFailure(t("modelConnections.failed")));
          if (command[0] !== "refresh") {
            endSession();
            onClose();
          }
        }
      } catch (error) {
        if (token === generation.current) {
          if (error instanceof CatalogUnsupported) setFailure(t("modelConnections.upgrade"));
          else
            setFailure(
              error instanceof ConnectionFailure ? error.message : t("modelConnections.failed"),
            );
        }
      } finally {
        setBusy(false);
      }
    },
    [busy, client, refresh, onClose, endSession, t],
  );
  const openSaved = useCallback((item: Connection) => {
    setFailure(null);
    setEditor(item);
  }, []);
  const modelIcon = useMemo(() => <ModelIcon />, []);
  const retry = useCallback(() => run("list", {}), [run]);
  const openNew = useCallback(() => {
    setFailure(null);
    setEditor("model-" + randomUUID());
  }, []);
  const available = useMemo(() => {
    const added = new Set(providers?.map((entry) => entry.provider) ?? []);
    return rankProviderCatalog(
      catalog.filter((entry) => !added.has(entry.id)),
      search,
    );
  }, [catalog, providers, search]);

  const handleAdd = useCallback(
    (entry: AcpProviderCatalogItem) => {
      const startedIn = sessionRef.current;
      void add(entry).then((added) => {
        // Closed before the add finished: the provider is added, but the user has moved on.
        if (!added || sessionRef.current !== startedIn) return added;
        endSession();
        onAdded(entry.id);
        return added;
      });
    },
    [add, endSession, onAdded],
  );

  const header = useMemo<SheetHeader>(
    () => ({
      title: t("settings.providers.addProvider"),
      back: frame.returns
        ? {
            onPress: handleClose,
            accessibilityLabel: t("settings.providers.detail.backToProviders"),
          }
        : undefined,
      search: {
        onChange: setSearch,
        placeholder: t("providerCatalog.search"),
        resetKey: session,
        testID: "provider-catalog-search",
      },
    }),
    [frame.returns, handleClose, session, t],
  );

  const formHeader: SheetHeader = {
    title: t("modelConnections.title"),
    back: {
      onPress: () => {
        if (!busy) {
          if (visible) leaveEditor();
          else handleClose();
        }
      },
      accessibilityLabel: t("common.back"),
    },
  };
  return (
    <>
      {connections?.length ? (
        <SettingsSection title={t("modelConnections.section")}>
          <SettingsCard>
            {connections.map((item) => (
              <ModelRow key={item.id} busy={busy} item={item} run={run} open={openSaved} />
            ))}
            {failure && !editor ? <SettingsRow error={failure} /> : null}
          </SettingsCard>
        </SettingsSection>
      ) : null}
      <AdaptiveModalSheet
        header={editor ? formHeader : header}
        visible={visible || editor !== null}
        onClose={handleClose}
        showCloseButton={!frame.returns}
        desktopMaxWidth={frame.desktopMaxWidth}
        desktopHeight={frame.desktopHeight}
        snapPoints={frame.snapPoints}
        testID="add-provider-sheet"
      >
        {editor ? (
          <ModelConnectionForm entry={editor} busy={busy} run={run} error={failure} />
        ) : (
          <>
            {!search.trim() ||
            [t("modelConnections.title"), "OmniRoute", "OpenAI", "Anthropic"].some((name) =>
              name.toLowerCase().includes(search.trim().toLowerCase()),
            ) ? (
              <SettingsCard>
                <SettingsDetailRow
                  testID="add-model-provider"
                  leading={modelIcon}
                  label={t("modelConnections.title")}
                  hint={
                    unavailable ? t("modelConnections.failed") : "OmniRoute · OpenAI · Anthropic"
                  }
                  hintStatus={unavailable ? "error" : undefined}
                  disabled={busy || addingProviderId !== null}
                  onPress={unavailable ? retry : openNew}
                />
              </SettingsCard>
            ) : null}
            <SettingsCard>
              {available.length === 0 ? (
                <SettingsRow hint={t("providerCatalog.noProviders")} />
              ) : (
                available.map((entry) => (
                  <CatalogRow
                    key={entry.id}
                    entry={entry}
                    adding={addingProviderId === entry.id}
                    disabled={addingProviderId !== null}
                    onAdd={handleAdd}
                  />
                ))
              )}
            </SettingsCard>
          </>
        )}
      </AdaptiveModalSheet>
    </>
  );
}

function CatalogRow({
  entry,
  adding,
  disabled,
  onAdd,
}: {
  entry: AcpProviderCatalogItem;
  adding: boolean;
  disabled: boolean;
  onAdd: (entry: AcpProviderCatalogItem) => void;
}) {
  const { t } = useTranslation();
  const handleAdd = useCallback(() => onAdd(entry), [entry, onAdd]);
  const icon = useMemo(
    () =>
      entry.iconSvg ? (
        <ThemedSvgXml
          xml={entry.iconSvg}
          width={ICON_SIZE.md}
          height={ICON_SIZE.md}
          uniProps={foregroundColorMapping}
        />
      ) : (
        <ThemedPackagePlus size={ICON_SIZE.md} uniProps={foregroundColorMapping} />
      ),
    [entry.iconSvg],
  );
  return (
    <SettingsRow
      leading={icon}
      label={entry.title}
      hint={entry.description}
      testID={`provider-catalog-row-${entry.id}`}
    >
      <Button
        variant="outline"
        onPress={handleAdd}
        loading={adding}
        disabled={disabled}
        accessibilityLabel={t("providerCatalog.actions.addProvider", { provider: entry.title })}
        testID={`install-provider-${entry.id}`}
      >
        {adding ? t("providerCatalog.actions.adding") : t("providerCatalog.actions.add")}
      </Button>
    </SettingsRow>
  );
}

function ModelRow({
  busy,
  item,
  run,
  open,
}: {
  busy: boolean;
  item: Connection;
  run: (...command: Command) => void;
  open: (item: Connection) => void;
}) {
  const { t } = useTranslation();
  const icon = useMemo(() => <ModelIcon kind={item.kind} />, [item.kind]);
  const edit = useCallback(() => open(item), [open, item]);
  const refresh = useCallback(() => run("refresh", { id: item.id }), [run, item.id]);
  const control = useMemo(
    () => (
      <Button
        variant="ghost"
        disabled={busy}
        accessibilityLabel={t("settings.providers.diagnostic.refresh")}
        onPress={refresh}
      >
        {t("settings.providers.diagnostic.refresh")}
      </Button>
    ),
    [busy, refresh, t],
  );
  return (
    <SettingsDetailRow
      testID={`model-connection-${item.id}`}
      leading={icon}
      label={item.label}
      hint={item.error || `${protocols[item.api]} · ${item.baseUrl}`}
      hintStatus={item.error ? "error" : undefined}
      summary={item.catalog ? `${item.count} / ${item.catalog.length}` : String(item.count)}
      disabled={busy}
      onPress={edit}
      control={control}
    />
  );
}
