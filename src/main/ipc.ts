import { ipcMain, shell, app, type WebContents } from "electron";
import { IPC, type OverlaySyncPayload } from "@shared/ipc";
import { sanitizeErrorText } from "@shared/feedback";
import type {
  ApiKeyProvider,
  LlmRequest,
  SettingsPatch,
  SttTranscribeRequest,
} from "@shared/types";
import {
  DEFAULT_SETTINGS,
  getRendererSettings,
  getSettings,
  resetSettings,
  saveSettings,
  setApiKey,
} from "./settings";
import { listProviderModels, streamAnswer, testLlmConnection } from "./llm";
import { transcribeCloud } from "./stt";
import { getPlatformInfo } from "./platform";
import {
  applyClickThrough,
  applyHideFromDock,
  beginOverlayDrag,
  endOverlayDrag,
  getControlWindow,
  getOverlayWindow,
  hideControlWindow,
  moveOverlayDrag,
  setMainWindowContentProtection,
  setOverlayContentProtection,
  setOverlayFocusable,
  setOverlayVisible,
  showControlWindow,
  toggleOverlay,
  togglePanicHide,
} from "./windows";

const VALID_KEY_PROVIDERS = new Set<ApiKeyProvider>([
  "anthropic",
  "openai",
  "gemini",
  "groq",
  "openai-compatible",
]);

const activeLlm = new Map<string, AbortController>();
let lastOverlayPayload: OverlaySyncPayload | null = null;
let ipcRegistered = false;

export function registerIpc(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;
  // ---- settings ----
  ipcMain.handle(IPC.settingsGet, () => getRendererSettings());
  ipcMain.handle(IPC.settingsSet, (_e, partial: SettingsPatch) => saveSettings(partial));
  ipcMain.handle(IPC.settingsSetApiKey, (_e, provider: ApiKeyProvider, value: string) => {
    if (!VALID_KEY_PROVIDERS.has(provider) || typeof value !== "string") {
      throw new Error("Invalid API key provider or value.");
    }
    return setApiKey(provider, value);
  });
  ipcMain.handle(IPC.settingsReset, () => {
    const next = resetSettings();
    applyClickThrough(DEFAULT_SETTINGS.overlay.clickThrough);
    setOverlayContentProtection(DEFAULT_SETTINGS.overlay.contentProtection);
    setMainWindowContentProtection(DEFAULT_SETTINGS.overlay.protectMainWindow);
    setOverlayFocusable(!DEFAULT_SETTINGS.overlay.neverStealFocus);
    applyHideFromDock(DEFAULT_SETTINGS.overlay.hideFromDock);
    return next;
  });

  // ---- cloud STT (single utterance) ----
  ipcMain.handle(IPC.sttTranscribe, (_e, req: SttTranscribeRequest) => transcribeCloud(req));

  // ---- LLM connection test & model discovery ----
  ipcMain.handle(IPC.llmTest, () => testLlmConnection(getSettings()));
  ipcMain.handle(IPC.llmListModels, (_e, provider: string) =>
    listProviderModels(getSettings(), provider),
  );

  // ---- LLM streaming ----
  ipcMain.on(IPC.llmStart, async (e, req: LlmRequest) => {
    if (!req || typeof req.requestId !== "string" || !req.requestId.trim()) return;
    activeLlm.get(req.requestId)?.abort();
    const controller = new AbortController();
    activeLlm.set(req.requestId, controller);
    const sender: WebContents = e.sender;
    const onDestroyed = (): void => controller.abort();
    sender.once("destroyed", onDestroyed);
    try {
      await streamAnswer(
        getSettings(),
        req,
        (delta) => {
          if (!sender.isDestroyed()) sender.send(IPC.llmToken, { requestId: req.requestId, delta });
        },
        controller.signal,
      );
      if (!sender.isDestroyed()) sender.send(IPC.llmEnd, { requestId: req.requestId });
    } catch (err) {
      const message = sanitizeErrorText(err);
      const aborted = controller.signal.aborted;
      if (!sender.isDestroyed()) {
        sender.send(IPC.llmEnd, { requestId: req.requestId, error: aborted ? undefined : message });
      }
    } finally {
      if (!sender.isDestroyed()) sender.removeListener("destroyed", onDestroyed);
      if (activeLlm.get(req.requestId) === controller) {
        activeLlm.delete(req.requestId);
      }
    }
  });

  ipcMain.on(IPC.llmCancel, (_e, requestId: string) => {
    activeLlm.get(requestId)?.abort();
    activeLlm.delete(requestId);
  });

  // ---- overlay / window control ----
  ipcMain.on(IPC.overlayToggle, () => toggleOverlay());
  ipcMain.on(IPC.overlaySetVisible, (_e, visible: boolean) => setOverlayVisible(visible));
  ipcMain.on(IPC.overlaySetClickThrough, (_e, enabled: boolean) => applyClickThrough(enabled));
  ipcMain.on(IPC.overlaySetContentProtection, (_e, enabled: boolean) =>
    setOverlayContentProtection(enabled),
  );
  ipcMain.on(IPC.overlaySetFocusable, (_e, focusable: boolean) => setOverlayFocusable(focusable));
  ipcMain.on(IPC.overlaySetHideFromDock, (_e, hidden: boolean) => applyHideFromDock(hidden));
  ipcMain.on(IPC.overlayDragStart, () => beginOverlayDrag());
  ipcMain.on(IPC.overlayDragMove, () => moveOverlayDrag());
  ipcMain.on(IPC.overlayDragEnd, () => endOverlayDrag());
  ipcMain.on(IPC.panicToggle, () => togglePanicHide());

  // ---- control -> overlay relay ----
  ipcMain.on(IPC.overlayPush, (_e, payload: OverlaySyncPayload) => {
    lastOverlayPayload = payload;
    const overlay = getOverlayWindow();
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send(IPC.overlaySync, payload);
  });

  ipcMain.on(IPC.overlayRequestSync, (e) => {
    if (lastOverlayPayload && !e.sender.isDestroyed()) {
      e.sender.send(IPC.overlaySync, lastOverlayPayload);
    }
  });

  ipcMain.on(IPC.overlayTriggerAnswer, () => {
    const control = getControlWindow();
    if (control && !control.isDestroyed()) control.webContents.send(IPC.hotkeyAnswer);
  });

  // ---- app ----
  ipcMain.handle(IPC.appGetPlatform, () => getPlatformInfo());
  ipcMain.on(IPC.appShowControl, () => showControlWindow());
  ipcMain.on(IPC.appHideControl, () => hideControlWindow());
  ipcMain.on(IPC.appSetMainContentProtection, (_e, enabled: boolean) =>
    setMainWindowContentProtection(enabled),
  );
  ipcMain.on(IPC.openExternal, (_e, url: string) => {
    if (typeof url === "string" && /^https?:\/\//i.test(url)) shell.openExternal(url);
  });
  ipcMain.on(IPC.appQuit, () => app.quit());
}
