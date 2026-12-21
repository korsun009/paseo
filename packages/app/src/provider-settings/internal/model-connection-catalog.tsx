import { memo, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { SettingsCard, SettingsSelect } from "@/components/settings";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { bySizing, TOUCH_TARGET } from "@/components/ui/control-geometry";
import { IndependentScrollBoundary } from "@/components/ui/independent-scroll-boundary";
import { SearchField } from "@/components/ui/search-field";
import { settingsStyles } from "@/styles/settings";
import { changeSelection, filterCatalog, modelSource, type CatalogItem } from "./model-connections";

const PAGE = 50;

export function ModelConnectionCatalog({
  catalog,
  selectedIds,
  onChange,
  busy,
}: {
  catalog: CatalogItem[];
  selectedIds: string[] | undefined;
  onChange: (ids: string[] | undefined) => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [prefix, setPrefix] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const sources = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of catalog) {
      const key = modelSource(item.id) ?? "/";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [
      { value: "", label: t("modelConnections.allSources") },
      ...Array.from(counts.keys())
        .sort()
        .map((key) => ({
          value: key,
          label:
            (key === "/" ? t("modelConnections.noSource") : key) + " (" + counts.get(key) + ")",
        })),
    ];
  }, [catalog, t]);
  const source = sources.some((option) => option.value === prefix) ? prefix : "";
  const matches = useMemo(
    () => filterCatalog(catalog, source === "/" ? null : source, query),
    [catalog, source, query],
  );
  const selected = useMemo(
    () => new Set(selectedIds ?? catalog.map((item) => item.id)),
    [catalog, selectedIds],
  );
  const total = catalog.filter((item) => selected.has(item.id)).length;
  const inResults = matches.filter((item) => selected.has(item.id)).length;
  const filtered = source !== "" || Boolean(query.trim());
  const choose = useCallback(
    () => onChange(changeSelection(catalog, selectedIds, matches, true)),
    [catalog, matches, selectedIds, onChange],
  );
  const clear = useCallback(
    () => onChange(filtered ? changeSelection(catalog, selectedIds, matches, false) : []),
    [catalog, filtered, matches, selectedIds, onChange],
  );
  const toggle = useCallback(
    (item: CatalogItem) =>
      onChange(changeSelection(catalog, selectedIds, [item], !selected.has(item.id))),
    [catalog, selectedIds, selected, onChange],
  );
  const automatic = useCallback(
    () => onChange(selectedIds === undefined ? catalog.map((item) => item.id) : undefined),
    [selectedIds, catalog, onChange],
  );
  const changeQuery = useCallback((value: string) => {
    setQuery(value);
    setLimit(PAGE);
  }, []);
  const changeSource = useCallback((value: string) => {
    setPrefix(value);
    setLimit(PAGE);
  }, []);
  const more = useCallback(() => setLimit((current) => current + PAGE), []);
  return (
    <View style={styles.group} testID="model-catalog">
      <SettingsCard>
        <SettingsSelect
          label={t("modelConnections.source")}
          value={source}
          options={sources}
          onValueChange={changeSource}
          disabled={busy}
        />
      </SettingsCard>
      <View style={styles.search}>
        <SearchField
          fullWidth
          value={query}
          onChangeText={changeQuery}
          placeholder={t("settings.providers.models.searchPlaceholder")}
          clearAccessibilityLabel={t("providerCatalog.clearSearch")}
          testID="model-search"
        />
      </View>
      <Text style={styles.summary} testID="model-count">
        {t("modelConnections.summary", {
          selected: total,
          total: catalog.length,
          matched: matches.length,
        })}
      </Text>
      <View style={styles.actions}>
        <Button
          variant="outline"
          onPress={choose}
          disabled={busy || inResults === matches.length}
          testID="model-select-results"
        >
          {t("modelConnections.choose")}
        </Button>
        <Button
          variant="outline"
          onPress={clear}
          disabled={
            busy || (filtered ? inResults === 0 : selected.size === 0 && selectedIds !== undefined)
          }
          testID="model-clear-results"
        >
          {t("modelConnections.clear")}
        </Button>
      </View>
      <CheckboxRow
        checked={selectedIds === undefined}
        onToggle={automatic}
        accessibilityLabel={t("modelConnections.auto")}
        disabled={busy}
        style={styles.auto}
        testID="model-all-future"
      >
        <Text style={styles.title}>{t("modelConnections.auto")}</Text>
      </CheckboxRow>
      {matches.length === 0 ? (
        <Text style={styles.secondary}>
          {t(
            catalog.length
              ? "settings.providers.models.noSearchMatches"
              : "settings.providers.models.noneDetected",
          )}
        </Text>
      ) : (
        <View style={settingsStyles.card}>
          <IndependentScrollBoundary activateOnStart={false}>
            <ScrollView
              key={JSON.stringify([query, source])}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              style={styles.list}
              testID="model-results"
            >
              {matches.slice(0, limit).map((item) => (
                <ModelChoice
                  key={item.id}
                  item={item}
                  checked={selected.has(item.id)}
                  busy={busy}
                  toggle={toggle}
                />
              ))}
              {matches.length > limit ? (
                <Button onPress={more} variant="ghost">
                  {t("modelConnections.more")}
                </Button>
              ) : null}
            </ScrollView>
          </IndependentScrollBoundary>
        </View>
      )}
    </View>
  );
}

const ModelChoice = memo(function ModelChoice({
  item,
  checked,
  busy,
  toggle,
}: {
  item: CatalogItem;
  checked: boolean;
  busy: boolean;
  toggle: (item: CatalogItem) => void;
}) {
  const handle = useCallback(() => toggle(item), [item, toggle]);
  const source = modelSource(item.id);
  const shortId = source ? item.id.slice(source.length + 1) : item.id;
  const label =
    source && item.name.startsWith(source + "/") ? item.name.slice(source.length + 1) : item.name;
  const title = label || shortId;
  const { t } = useTranslation();
  const context = item.contextWindow
    ? t("modelConnections.context", { tokens: item.contextWindow.toLocaleString() })
    : undefined;
  const details = [source, context].filter(Boolean).join(" · ");
  return (
    <CheckboxRow
      checked={checked}
      onToggle={handle}
      disabled={busy}
      accessibilityLabel={title + " " + item.id}
      style={[styles.row, settingsStyles.rowBorder]}
      testID={`model-choice-${item.id}`}
    >
      <View style={styles.copy}>
        <View style={styles.heading}>
          <Text style={styles.title}>{title}</Text>
          {details ? <Text style={styles.detail}>{details}</Text> : null}
        </View>
        {title.toLowerCase() !== shortId.toLowerCase() ? (
          <Text style={styles.secondary}>{shortId}</Text>
        ) : null}
      </View>
    </CheckboxRow>
  );
});

const styles = StyleSheet.create((theme) => ({
  group: { gap: theme.spacing[2] },
  search: { flexDirection: "row" },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: theme.spacing[2] },
  list: { maxHeight: 320 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    gap: theme.spacing[3],
    minHeight: bySizing({ touch: TOUCH_TARGET, pointer: 0 }),
  },
  auto: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    minHeight: bySizing({ touch: TOUCH_TARGET, pointer: 0 }),
  },
  copy: { flex: 1, minWidth: 0, gap: theme.spacing[1] },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: theme.spacing[1],
  },
  title: { fontSize: theme.fontSize.base, color: theme.colors.foreground, flexShrink: 1 },
  summary: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted },
  detail: { fontSize: theme.fontSize.sm, color: theme.colors.foregroundMuted, flexShrink: 1 },
  secondary: {
    fontFamily: theme.fontFamily.mono,
    fontSize: theme.fontSize.code,
    color: theme.colors.foregroundMuted,
    flexShrink: 1,
  },
}));
