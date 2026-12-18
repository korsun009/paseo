import { fetch } from "expo/fetch";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AppState,
  Image,
  Keyboard,
  PixelRatio,
  ScrollView,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type NativeTouchEvent,
} from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import type { AttachmentMetadata, WorkspaceComposerAttachment } from "@/attachments/types";
import { deleteAttachments, persistAttachmentFromDataUrl } from "@/attachments/service";
import { useAttachmentPreviewUrl } from "@/attachments/use-attachment-preview-url";
import {
  buildWorkspaceAttachmentScopeKey,
  useWorkspaceAttachments,
  useWorkspaceAttachmentsStore,
} from "@/attachments/workspace-attachments-store";
import { useRetainedPanelActive } from "@/components/retained-panel";
import { Button } from "@/components/ui/button";
import { FormTextInput } from "@/components/ui/form-field";
import { useHtmlPreviewNavigationGuard } from "@/file-panels/html-preview-navigation";
import { useAppSettings } from "@/hooks/use-settings";
import { useStableEvent } from "@/hooks/use-stable-event";
import {
  annotationSite,
  browserAttachment,
  buildReader,
  captureReaderPreview,
  hitScript,
  isReaderSource,
  isShortTap,
  readHit,
  readPublicHtml,
  type Hit,
  type Tap,
} from "./annotation.native";

interface BrowserPaneProps {
  browserId: string;
  serverId: string;
  workspaceId: string;
  cwd: string | null;
  isInteractive?: boolean;
  onFocusPane?: () => void;
}

type Page = ReturnType<typeof buildReader>;
type Item = Extract<WorkspaceComposerAttachment, { kind: "browser_element" }>;
interface Draft {
  origin: string;
  hit: Hit | null;
  original?: Item;
  image?: string;
  stored?: AttachmentMetadata;
  skipped?: boolean;
}

// Match all schemes so react-native-webview never delegates a rejected URL to Linking.
const allSchemes = ["*"];

function Reader({
  page,
  reviewing,
  screenshots,
  onSelect,
}: {
  page: Page;
  reviewing: boolean;
  screenshots: boolean;
  onSelect: (hit: Hit, image?: string) => void;
}) {
  const { t } = useTranslation();
  const web = useRef<WebView>(null);
  const surface = useRef<View>(null);
  const source = useMemo(() => ({ html: page.html, baseUrl: "about:blank" }), [page]);
  const allowInitialLoad = useHtmlPreviewNavigationGuard(page.html);
  const [ready, setReady] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [missed, setMissed] = useState(false);
  const size = useRef({ width: 0, height: 0 });
  const sequence = useRef(0);
  const pending = useRef<{ tap: Tap; allowShot: boolean; processing: boolean } | null>(null);
  const start = useRef<NativeTouchEvent | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const cancelTap = useStableEvent(() => {
    start.current = null;
    pending.current = null;
    clearTimeout(timeout.current);
  });
  useLayoutEffect(() => {
    if (!screenshots && pending.current) pending.current.allowShot = false;
  }, [screenshots]);
  useLayoutEffect(() => {
    const subscription = AppState.addEventListener("change", cancelTap);
    return () => {
      subscription.remove();
      cancelTap();
    };
  }, [cancelTap]);
  useLayoutEffect(() => {
    cancelTap();
    setSelecting(false);
    setMissed(false);
    if (!reviewing) {
      web.current?.injectJavaScript(
        "document.querySelector('[data-picked]')?.removeAttribute('data-picked');true;",
      );
    }
  }, [reviewing, page, cancelTap]);

  const pick = useStableEvent((event: GestureResponderEvent) => {
    const first = start.current;
    start.current = null;
    if (!isShortTap(first, event.nativeEvent) || event.nativeEvent.touches.length) return;
    const { width, height } = size.current;
    const x = event.nativeEvent.locationX / width;
    const y = event.nativeEvent.locationY / height;
    if (!ready || reviewing || !selecting || !(x >= 0 && x < 1 && y >= 0 && y < 1)) return;
    cancelTap();
    setMissed(false);
    const tap = { id: ++sequence.current, x, y };
    pending.current = { tap, allowShot: screenshots, processing: false };
    timeout.current = setTimeout(() => {
      pending.current = null;
      setMissed(true);
    }, 1200);
    web.current?.injectJavaScript(hitScript(tap));
  });

  const receive = useStableEvent(async ({ nativeEvent }: WebViewMessageEvent) => {
    if (!ready || reviewing || !selecting || !isReaderSource(nativeEvent.url)) return;
    const operation = pending.current;
    if (!operation || operation.processing) return;
    const hit = readHit(nativeEvent.data, operation.tap, page.targets);
    if (!hit) return;
    operation.processing = true;
    clearTimeout(timeout.current);
    const target = surface.current;
    const current = () => pending.current === operation && surface.current === target;
    const canCapture = () => current() && operation.allowShot && AppState.currentState === "active";
    const complete = (selection: Hit, image?: string) => {
      if (!current()) return;
      cancelTap();
      setSelecting(false);
      onSelect(selection, operation.allowShot ? image : undefined);
    };
    timeout.current = setTimeout(() => complete(hit), 3500);
    const pixels = size.current.width * size.current.height * PixelRatio.get() ** 2;
    const image = await captureReaderPreview({
      enabled: screenshots && operation.allowShot,
      safe: page.safeToCapture && pixels > 0 && pixels <= 8_000_000,
      isCurrent: () => canCapture() && !!target,
      capture: async () => {
        const { captureRef } = await import("react-native-view-shot");
        if (!target || !canCapture()) return "";
        return captureRef(target, { format: "png", result: "data-uri" });
      },
    });
    complete(hit, image);
  });

  const beginLoad = useStableEvent(() => {
    cancelTap();
    setReady(false);
  });
  const loaded = useStableEvent(({ nativeEvent }: { nativeEvent: { url: string } }) =>
    setReady(nativeEvent.url === "about:blank"),
  );
  const loadFailed = useStableEvent(() => {
    beginLoad();
    setMissed(true);
  });
  const resize = useStableEvent(({ nativeEvent }: LayoutChangeEvent) => {
    cancelTap();
    size.current = nativeEvent.layout;
  });
  const takeGesture = useStableEvent(() => true);
  const beginGesture = useStableEvent(({ nativeEvent }: GestureResponderEvent) => {
    cancelTap();
    if (nativeEvent.touches.length === 1) start.current = nativeEvent;
  });
  const checkTouches = useStableEvent(({ nativeEvent }: GestureResponderEvent) => {
    if (nativeEvent.touches.length !== 1) cancelTap();
  });
  const checkMotion = useStableEvent(({ nativeEvent }: GestureResponderEvent) => {
    if (!isShortTap(start.current, nativeEvent)) cancelTap();
  });
  const toggleSelection = useStableEvent(() => {
    cancelTap();
    setMissed(false);
    setSelecting(!selecting);
  });

  return (
    <View style={styles.fill}>
      <View style={styles.fill}>
        {/* The overlay, address field and all app controls must stay outside the capture ref. */}
        <View ref={surface} collapsable={false} style={styles.fill} onLayout={cancelTap}>
          <WebView
            ref={web}
            source={source}
            originWhitelist={allSchemes}
            onShouldStartLoadWithRequest={allowInitialLoad}
            onMessage={receive}
            onScroll={cancelTap}
            onLoadStart={beginLoad}
            onLoad={loaded}
            onError={loadFailed}
            javaScriptEnabled
            javaScriptCanOpenWindowsAutomatically={false}
            setSupportMultipleWindows={false}
            allowFileAccess={false}
            allowFileAccessFromFileURLs={false}
            allowUniversalAccessFromFileURLs={false}
            domStorageEnabled={false}
            geolocationEnabled={false}
            mixedContentMode="never"
            thirdPartyCookiesEnabled={false}
            sharedCookiesEnabled={false}
            cacheEnabled={false}
            allowsLinkPreview={false}
            dataDetectorTypes="none"
            mediaCapturePermissionGrantType="deny"
            setBuiltInZoomControls={false}
            automaticallyAdjustContentInsets={false}
            contentInsetAdjustmentBehavior="never"
            scrollEnabled={!selecting}
            bounces={false}
          />
        </View>
        {selecting && !reviewing ? (
          <View
            style={styles.overlay}
            onLayout={resize}
            onStartShouldSetResponder={takeGesture}
            onResponderGrant={beginGesture}
            onTouchStart={checkTouches}
            onResponderMove={checkMotion}
            onResponderTerminate={cancelTap}
            onResponderRelease={pick}
          />
        ) : null}
      </View>
      {!reviewing ? (
        <View style={styles.actions}>
          {missed || selecting ? (
            <Text style={styles.hint}>
              {missed
                ? t("workspace.browser.controls.selectorFailed")
                : t("workspace.browser.native.tap", {
                    defaultValue: "Tap an element in the preview.",
                  })}
            </Text>
          ) : null}
          <Button size="sm" disabled={!ready} variant="secondary" onPress={toggleSelection}>
            {selecting
              ? t("common.actions.cancel")
              : t("workspace.browser.controls.annotateElement")}
          </Button>
        </View>
      ) : null}
    </View>
  );
}

export function BrowserPane({
  browserId,
  serverId,
  workspaceId,
  cwd,
  isInteractive = true,
  onFocusPane,
}: BrowserPaneProps) {
  const { t } = useTranslation();
  const active = useRetainedPanelActive();
  const scopeKey = cwd ? buildWorkspaceAttachmentScopeKey({ serverId, workspaceId, cwd }) : "";
  if (!scopeKey) return <Text style={styles.hint}>{t("common.loading")}</Text>;
  return (
    <View style={styles.fill} onTouchStart={onFocusPane}>
      <WebsitePane
        key={JSON.stringify([browserId, scopeKey])}
        scopeKey={scopeKey}
        interactive={active && isInteractive}
      />
    </View>
  );
}

interface ReviewProps {
  draft: Draft;
  interactive: boolean;
  screenshots: boolean;
  stale: boolean;
  onClose: () => void;
  onCommit: (item: Item | null) => void;
}

function Review({ draft, interactive, screenshots, stale, onClose, onCommit }: ReviewProps) {
  const { t } = useTranslation();
  const [comment, setComment] = useState(draft.original?.attachment.comment ?? "");
  const [keepImage, setKeepImage] = useState(Boolean(draft.image || draft.stored));
  const [skipped, setSkipped] = useState(draft.skipped);
  const [saving, setSaving] = useState(false);
  const [imageReady, setImageReady] = useState(false);
  const operation = useRef<object | null>(null);
  const storedPreview = useAttachmentPreviewUrl(keepImage ? draft.stored : undefined);
  const preview = browserAttachment(draft.origin, draft.hit, comment);
  const editable = interactive && !stale && !saving;
  const allowSave = editable && !!comment.trim() && (!keepImage || (screenshots && imageReady));

  const discardImage = useStableEvent((failed: boolean) => {
    operation.current = null;
    setSaving(false);
    setKeepImage(false);
    setSkipped(failed);
  });
  const imageFailed = useStableEvent(() => discardImage(true));
  const removeImage = useStableEvent(() => discardImage(false));
  const imageLoaded = useStableEvent(() => setImageReady(true));
  const close = useStableEvent(() => {
    operation.current = null;
    onClose();
  });
  const remove = useStableEvent(() => {
    if (editable && draft.original) onCommit(null);
  });
  useLayoutEffect(
    () => () => {
      operation.current = null;
    },
    [],
  );
  useLayoutEffect(() => {
    if (keepImage && (!screenshots || !interactive || stale || storedPreview.status === "failed")) {
      discardImage(true);
    }
  }, [discardImage, interactive, keepImage, screenshots, stale, storedPreview.status]);

  const save = useStableEvent(async () => {
    if (!allowSave || operation.current) return;
    const token = {};
    operation.current = token;
    let screenshot = keepImage ? draft.stored : undefined;
    if (keepImage && draft.image) {
      setSaving(true);
      try {
        screenshot = await persistAttachmentFromDataUrl({
          dataUrl: draft.image,
          mimeType: "image/png",
          fileName: "page.png",
        });
      } catch {
        if (operation.current === token) discardImage(true);
        return;
      }
      if (operation.current !== token) {
        await deleteAttachments([screenshot]);
        return;
      }
    }
    onCommit({
      kind: "browser_element",
      attachment: { ...preview, ...(screenshot ? { screenshot } : {}) },
    });
  });
  const source = useMemo(() => {
    if (!keepImage || !screenshots) return undefined;
    if (draft.image) return { uri: draft.image };
    if (storedPreview.status === "ready") return { uri: storedPreview.url };
    return undefined;
  }, [draft.image, keepImage, screenshots, storedPreview]);

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.review}
      style={styles.fill}
    >
      <Text style={styles.label}>{preview.url}</Text>
      {draft.hit ? (
        <Text style={styles.hint}>
          {preview.selector} · {preview.boundingRect.width}×{preview.boundingRect.height} ·{" "}
          {preview.outerHTML}
        </Text>
      ) : null}
      <Text style={styles.hint}>
        {t("workspace.browser.native.review", {
          defaultValue:
            "Scripts, forms and original attributes were removed. Check the content for private details before attaching.",
        })}
      </Text>
      {keepImage && screenshots ? (
        <>
          {source ? (
            <Image
              source={source}
              resizeMode="contain"
              style={styles.image}
              accessibilityLabel={t("workspace.browser.native.screenshot", {
                defaultValue: "Screenshot of the cleaned preview",
              })}
              onLoad={imageLoaded}
              onError={imageFailed}
            />
          ) : null}
          <Button size="sm" variant="ghost" onPress={removeImage}>
            {t("workspace.browser.native.removeScreenshot", { defaultValue: "Remove screenshot" })}
          </Button>
        </>
      ) : null}
      {skipped ? (
        <Text style={styles.hint}>
          {t("workspace.browser.native.noCapture", {
            defaultValue:
              "Screenshot unavailable or skipped for privacy. You can attach the note without it.",
          })}
        </Text>
      ) : null}
      <FormTextInput
        accessibilityLabel={t("workspace.browser.annotate.placeholder")}
        placeholder={t("workspace.browser.annotate.placeholder")}
        initialValue={comment}
        editable={editable}
        multiline
        numberOfLines={3}
        maxLength={2000}
        onChangeText={setComment}
      />
      <View style={styles.actions}>
        <Button variant="ghost" onPress={close}>
          {t("common.actions.cancel")}
        </Button>
        {draft.original && !stale ? (
          <Button variant="ghost" disabled={!editable} onPress={remove}>
            {t("annotations.remove")}
          </Button>
        ) : null}
        <Button loading={saving} disabled={!allowSave} onPress={save}>
          {draft.original ? t("common.actions.save") : t("workspace.browser.annotate.submit")}
        </Button>
      </View>
    </ScrollView>
  );
}

function EditNote({
  item,
  interactive,
  onEdit,
}: {
  item: Item;
  interactive: boolean;
  onEdit: (item: Item) => void;
}) {
  const { t } = useTranslation();
  const edit = useStableEvent(() => onEdit(item));
  return (
    <Button size="sm" variant="secondary" disabled={!interactive} onPress={edit}>
      {t("workspace.browser.native.edit", { defaultValue: "Edit note" })} ·{" "}
      {item.attachment.comment?.slice(0, 24)}
    </Button>
  );
}

function WebsitePane({ scopeKey, interactive }: { scopeKey: string; interactive: boolean }) {
  const { t } = useTranslation();
  const { settings, isLoading, error } = useAppSettings();
  const screenshots = !isLoading && !error && settings.annotationScreenshotsEnabled;
  const [address, setAddress] = useState("");
  const site = annotationSite(address);
  const [page, setPage] = useState<Page | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const attachments = useWorkspaceAttachments(scopeKey);
  const [owned] = useState(() => new WeakMap<Item, number>());
  const nextId = useRef(0);
  const items = attachments.filter(
    (item): item is Item => item.kind === "browser_element" && owned.has(item),
  );
  const stale = !!draft?.original && !items.includes(draft.original);

  function stop() {
    request.current?.abort();
    request.current = null;
  }
  useEffect(() => stop, []);
  const open = useStableEvent(async () => {
    if (!site || !interactive || request.current) return;
    Keyboard.dismiss();
    setPage(null);
    setFailed(false);
    setLoading(true);
    const controller = new AbortController();
    request.current = controller;
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(site.url, {
        credentials: "omit",
        redirect: "error",
        headers: { Accept: "text/html", "Cache-Control": "no-store" },
        signal: controller.signal,
      });
      const html = await readPublicHtml(response);
      if (request.current === controller) {
        if (controller.signal.aborted) setFailed(true);
        else setPage(buildReader(html));
      }
    } catch {
      if (request.current === controller) setFailed(true);
    } finally {
      clearTimeout(timer);
      controller.abort();
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  });

  const changeAddress = useStableEvent((text: string) => {
    stop();
    setLoading(false);
    setFailed(false);
    setPage(null);
    setAddress(text);
  });

  const manual = useStableEvent(() => {
    if (!interactive || !site) return;
    Keyboard.dismiss();
    setDraft({ origin: site.origin, hit: null });
  });
  const select = useStableEvent((hit: Hit, image?: string) => {
    if (!interactive || !site || draft) return;
    setDraft({ origin: site.origin, hit, image, skipped: screenshots && !image });
  });
  const edit = useStableEvent((item: Item) => {
    Keyboard.dismiss();
    setDraft({
      origin: item.attachment.url,
      hit: item.attachment.boundingRect.width ? item.attachment : null,
      stored: item.attachment.screenshot,
      original: item,
    });
  });
  const close = useStableEvent(() => setDraft(null));
  const commit = useStableEvent((item: Item | null) => {
    const store = useWorkspaceAttachmentsStore.getState();
    const current = store.attachmentsByScope[scopeKey] ?? [];
    const original = draft?.original;
    if (item) owned.set(item, ++nextId.current);
    if (original) {
      // A sent or removed draft must never reappear. GC owns previously attached files.
      if (current.includes(original)) {
        store.setWorkspaceAttachments({
          scopeKey,
          attachments: item
            ? current.map((entry) => (entry === original ? item : entry))
            : current.filter((entry) => entry !== original),
        });
      }
    } else if (item) {
      store.addWorkspaceAttachment({ scopeKey, attachment: item });
    }
    close();
  });

  return (
    <View style={styles.container}>
      {!draft ? (
        <>
          <View style={styles.row}>
            <View style={styles.input}>
              <FormTextInput
                initialValue={address}
                accessibilityLabel={t("workspace.browser.controls.browserUrl")}
                placeholder="https://example.com"
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                keyboardType="url"
                maxLength={2048}
                onChangeText={changeAddress}
              />
            </View>
            <Button disabled={!site || !interactive || loading} onPress={open}>
              {loading
                ? t("common.loading")
                : t("workspace.browser.native.open", { defaultValue: "Preview" })}
            </Button>
          </View>
          {!page ? (
            <Text style={styles.hint}>
              {failed
                ? t("workspace.browser.native.failed", {
                    defaultValue:
                      "Preview unavailable. Use a page note or try a direct HTML URL without redirects.",
                  })
                : t("workspace.browser.native.hint", {
                    defaultValue:
                      "Enter a public HTTPS address without parameters. The static preview removes scripts, forms and images.",
                  })}
            </Text>
          ) : null}
          {site && !loading ? (
            <Button size="sm" variant="ghost" disabled={!interactive} onPress={manual}>
              {t("workspace.browser.native.manual", { defaultValue: "Add a page note" })}
            </Button>
          ) : null}
        </>
      ) : null}
      {page && site && interactive ? (
        <Reader page={page} reviewing={!!draft} screenshots={screenshots} onSelect={select} />
      ) : null}
      {draft ? (
        <Review
          draft={draft}
          interactive={interactive}
          screenshots={screenshots}
          stale={stale}
          onCommit={commit}
          onClose={close}
        />
      ) : null}
      {!draft && items.length > 0 ? (
        <ScrollView style={styles.pending} keyboardShouldPersistTaps="handled">
          {items.map((item) => (
            <EditNote key={owned.get(item)} item={item} interactive={interactive} onEdit={edit} />
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  fill: { flex: 1, minHeight: 0 },
  container: {
    flex: 1,
    minHeight: 0,
    gap: theme.spacing[2],
    padding: theme.spacing[2],
    backgroundColor: theme.colors.surface0,
  },
  row: { flexDirection: "row", alignItems: "center", gap: theme.spacing[2] },
  input: { flex: 1, minWidth: 0 },
  review: { gap: theme.spacing[2] },
  image: { width: "100%", height: 190 },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: theme.spacing[1],
    paddingTop: theme.spacing[1],
  },
  hint: { flexShrink: 1, color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
  label: { color: theme.colors.foreground, fontSize: theme.fontSize.base, fontWeight: "600" },
  pending: { flexGrow: 0, maxHeight: 96 },
  overlay: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
}));
