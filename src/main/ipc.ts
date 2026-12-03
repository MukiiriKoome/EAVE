import {
  ipcMain,
  shell,
  app,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from "electron";
import { IPC, type OverlaySyncPayload } from "@shared/ipc";
import { sanitizeErrorText } from "@shared/feedback";
import {
  isAllowedExternalUrl,
  isValidLlmProvider,
  sanitizeSettingsPatch,
  validateBenchmarkRequest,
  validateBooleanArg,
  validateLlmRequest,
  validateOverlaySyncPayload,
  validateSttRequest,
} from "@shared/ipcValidation";
import type { ApiKeyProvider } from "@shared/types";
import {
  getRendererSettings,
  getSettings,
  resetSettings,
  saveSettings,
  setApiKey,
} from "./settings";
import {
  listProviderModels,
  runProviderBenchmark,
  streamAnswer,
  testLlmConnection,
} from "./llm";
import {
  clearDiagnosticsHistory,
  getDiagnosticsSnapshot,
  resetProviderHealthOnCredentialChange,
} from "./diagnostics";
import { transcribeCloud } from "./stt";
import { getPlatformInfo } from "./platform";
import {
  applyClickThrough,
  applyHideFromDock,
  applyOverlayWorkspaceVisibility,
  beginOverlayDrag,
  broadcastPrivacyStatus,
  endOverlayDrag,
  getControlWindow,
  getOverlayWindow,
  getPrivacyRuntimeStatus,
  hideControlWindow,
  moveOverlayDrag,
  reapplyAllProtection,
  setMainWindowContentProtection,
  setOverlayContentProtection,
  setOverlayFocusable,
  setOverlayVisible,
  setOverlayVisibleOnAllWorkspaces,
  showControlWindow,
  toggleOverlay,
  togglePanicHide,
} from "./windows";

type SenderRole = "control" | "overlay";

const VALID_KEY_PROVIDERS = new Set<ApiKeyProvider>([
  "anthropic",
  "openai",
  "gemini",
  "groq",
  "fireworks",
  "openai-compatible",
]);

function isTrustedSender(
  e: IpcMainEvent | IpcMainInvokeEvent,
  allowed: SenderRole[],
): boolean {
  const sender = e.sender;
  if (!sender || sender.isDestroyed()) return false;
  if (e.senderFrame && sender.mainFrame && e.senderFrame !== sender.mainFrame) {
    return false;
  }
  const controlWc = getControlWindow()?.webContents;
  const overlayWc = getOverlayWindow()?.webContents;
  if (allowed.includes("control") && controlWc && sender === controlWc) return true;
  if (allowed.includes("overlay") && overlayWc && sender === overlayWc) return true;
  return false;
}

function assertTrustedSender(e: IpcMainInvokeEvent, allowed: SenderRole[]): void {
  if (!isTrustedSender(e, allowed)) {
    throw new Error("Unauthorized IPC sender.");
  }
}

const MAX_CONCURRENT_LLM_STREAMS = 2;
const activeLlm = new Map<
  string,
  { controller: AbortController; senderId: number; startedAt: number }
>();
let benchmarkController: AbortController | null = null;
let lastOverlayPayload: OverlaySyncPayload | null = null;
let ipcRegistered = false;

export function registerIpc(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;
  // ---- settings ----
  ipcMain.handle(IPC.settingsGet, (e) => {
    assertTrustedSender(e, ["control", "overlay"]);
    return getRendererSettings();
  });
  ipcMain.handle(IPC.settingsSet, (e, partial: unknown) => {
    assertTrustedSender(e, ["control", "overlay"]);
    const sanitized = sanitizeSettingsPatch(partial);
    // Overlay may only modify its own visual/interaction settings; privacy-sensitive
    // and control-only sections must be stripped.
    const sender = e.sender;
    const overlayWc = getOverlayWindow()?.webContents;
    const isOverlay = overlayWc && sender === overlayWc;
    if (isOverlay) {
      const allowedOverlayKeys = new Set(["opacity", "clickThrough", "fontSize"]);
      const overlayPatch = sanitized.overlay ? { ...sanitized.overlay } : ({} as Record<string, unknown>);
      for (const key of Object.keys(overlayPatch)) {
        if (!allowedOverlayKeys.has(key)) {
          delete overlayPatch[key];
        }
      }
      // Only keep overlay section if it has allowed keys; strip all other top-level sections
      const hasAllowed = Object.keys(overlayPatch).length > 0;
      for (const key of Object.keys(sanitized)) {
        if (key !== "overlay") delete (sanitized as Record<string, unknown>)[key];
      }
      if (hasAllowed) {
        (sanitized as Record<string, unknown>).overlay = overlayPatch;
      } else {
        delete (sanitized as Record<string, unknown>).overlay;
      }
    }
    const saved = saveSettings(sanitized);
    if (sanitized.overlay) {
      applyOverlayWorkspaceVisibility();
      broadcastPrivacyStatus();
    }
    if (sanitized.endpoints?.ollamaBaseUrl !== undefined) {
      resetProviderHealthOnCredentialChange("ollama", getSettings());
    }
    if (sanitized.endpoints?.openaiCompatibleBaseUrl !== undefined) {
      resetProviderHealthOnCredentialChange("openai-compatible", getSettings());
    }
    return saved;
  });
  ipcMain.handle(IPC.settingsSetApiKey, (e, provider: unknown, value: unknown) => {
    assertTrustedSender(e, ["control"]);
    if (
      typeof provider !== "string" ||
      !VALID_KEY_PROVIDERS.has(provider as ApiKeyProvider) ||
      typeof value !== "string" ||
      value.length > 2048
    ) {
      throw new Error("Invalid API key provider or value.");
    }
    const next = setApiKey(provider as ApiKeyProvider, value);
    if (isValidLlmProvider(provider)) {
      resetProviderHealthOnCredentialChange(provider, getSettings());
    }
    return next;
  });
  ipcMain.handle(IPC.settingsReset, (e) => {
    assertTrustedSender(e, ["control"]);
    const next = resetSettings();
    applyClickThrough(next.overlay.clickThrough);
    reapplyAllProtection();
    setOverlayFocusable(!next.overlay.neverStealFocus);
    applyHideFromDock(next.overlay.hideFromDock);
    applyOverlayWorkspaceVisibility();
    clearDiagnosticsHistory(getSettings());
    return next;
  });

  // ---- cloud STT (single utterance) ----
  ipcMain.handle(IPC.sttTranscribe, (e, req: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateSttRequest(req);
    if (!valid) {
      return { text: "", error: "Invalid audio transcription request." };
    }
    return transcribeCloud(valid);
  });

  // ---- LLM connection test, model discovery & diagnostics ----
  ipcMain.handle(IPC.llmTest, (e, provider?: unknown, model?: unknown) => {
    assertTrustedSender(e, ["control"]);
    // Pass raw override arguments straight through; invalid overrides must never fall
    // back silently to the active provider.
    return testLlmConnection(getSettings(), provider, model);
  });
  ipcMain.handle(IPC.llmListModels, (e, provider: unknown, forceRefresh?: unknown) => {
    assertTrustedSender(e, ["control"]);
    return listProviderModels(getSettings(), provider, forceRefresh === true);
  });
  ipcMain.handle(IPC.diagnosticsGet, (e) => {
    assertTrustedSender(e, ["control"]);
    return getDiagnosticsSnapshot(getSettings());
  });
  ipcMain.handle(IPC.diagnosticsClear, (e) => {
    assertTrustedSender(e, ["control"]);
    return clearDiagnosticsHistory(getSettings());
  });
  ipcMain.handle(IPC.diagnosticsRunBenchmark, async (e, req: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateBenchmarkRequest(req);
    if (!valid) {
      throw new Error("Invalid benchmark request parameters.");
    }
    if (benchmarkController) {
      benchmarkController.abort();
    }
    const controller = new AbortController();
    benchmarkController = controller;
    const sender = e.sender;
    const onDestroyed = (): void => controller.abort();
    sender.once("destroyed", onDestroyed);
    try {
      return await runProviderBenchmark(getSettings(), valid, controller.signal);
    } finally {
      if (!sender.isDestroyed()) sender.removeListener("destroyed", onDestroyed);
      if (benchmarkController === controller) {
        benchmarkController = null;
      }
    }
  });
  ipcMain.on(IPC.diagnosticsCancelBenchmark, (e) => {
    if (!isTrustedSender(e, ["control"])) return;
    benchmarkController?.abort();
    benchmarkController = null;
  });

  // ---- LLM streaming ----
  ipcMain.on(IPC.llmStart, async (e, req: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    const validReq = validateLlmRequest(req);
    if (!validReq) return;

    const sender: WebContents = e.sender;
    // Supersede any existing active stream for the same requestId or sender window.
    for (const [id, entry] of activeLlm.entries()) {
      if (id === validReq.requestId || entry.senderId === sender.id) {
        entry.controller.abort();
        activeLlm.delete(id);
      }
    }
    // Enforce global concurrent stream cap (evict oldest active stream if reached).
    while (activeLlm.size >= MAX_CONCURRENT_LLM_STREAMS) {
      let oldestId: string | null = null;
      let oldestStartedAt = Infinity;
      for (const [id, entry] of activeLlm.entries()) {
        if (entry.startedAt < oldestStartedAt) {
          oldestStartedAt = entry.startedAt;
          oldestId = id;
        }
      }
      if (!oldestId) break;
      activeLlm.get(oldestId)?.controller.abort();
      activeLlm.delete(oldestId);
    }

    const controller = new AbortController();
    activeLlm.set(validReq.requestId, {
      controller,
      senderId: sender.id,
      startedAt: Date.now(),
    });
    const onDestroyed = (): void => controller.abort();
    sender.once("destroyed", onDestroyed);
    try {
      await streamAnswer(
        getSettings(),
        validReq,
        (delta) => {
          if (!sender.isDestroyed()) {
            sender.send(IPC.llmToken, { requestId: validReq.requestId, delta });
          }
        },
        controller.signal,
      );
      if (!sender.isDestroyed()) sender.send(IPC.llmEnd, { requestId: validReq.requestId });
    } catch (err) {
      const message = sanitizeErrorText(err);
      const aborted = controller.signal.aborted;
      if (!sender.isDestroyed()) {
        sender.send(IPC.llmEnd, {
          requestId: validReq.requestId,
          error: aborted ? undefined : message,
        });
      }
    } finally {
      if (!sender.isDestroyed()) sender.removeListener("destroyed", onDestroyed);
      if (activeLlm.get(validReq.requestId)?.controller === controller) {
        activeLlm.delete(validReq.requestId);
      }
    }
  });

  ipcMain.on(IPC.llmCancel, (e, requestId: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    if (typeof requestId !== "string" || !requestId.trim()) return;
    const entry = activeLlm.get(requestId);
    if (entry && entry.senderId === e.sender.id) {
      entry.controller.abort();
      activeLlm.delete(requestId);
    }
  });

  // ---- overlay / window control ----
  ipcMain.on(IPC.overlayToggle, (e) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    toggleOverlay();
  });
  ipcMain.on(IPC.overlaySetVisible, (e, visible: unknown) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    const b = validateBooleanArg(visible);
    if (b !== null) setOverlayVisible(b);
  });
  ipcMain.on(IPC.overlaySetClickThrough, (e, enabled: unknown) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    const b = validateBooleanArg(enabled);
    if (b !== null) applyClickThrough(b);
  });
  ipcMain.on(IPC.overlaySetContentProtection, (e, enabled: unknown) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    const b = validateBooleanArg(enabled);
    if (b !== null) setOverlayContentProtection(b);
  });
  ipcMain.on(IPC.overlaySetFocusable, (e, focusable: unknown) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    const b = validateBooleanArg(focusable);
    if (b !== null) setOverlayFocusable(b);
  });
  ipcMain.on(IPC.overlaySetHideFromDock, (e, hidden: unknown) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    const b = validateBooleanArg(hidden);
    if (b !== null) applyHideFromDock(b);
  });
  ipcMain.on(IPC.overlaySetVisibleOnAllWorkspaces, (e, enabled: unknown) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    const b = validateBooleanArg(enabled);
    if (b !== null) setOverlayVisibleOnAllWorkspaces(b);
  });
  ipcMain.on(IPC.overlayDragStart, (e) => {
    if (!isTrustedSender(e, ["overlay", "control"])) return;
    beginOverlayDrag();
  });
  ipcMain.on(IPC.overlayDragMove, (e) => {
    if (!isTrustedSender(e, ["overlay", "control"])) return;
    moveOverlayDrag();
  });
  ipcMain.on(IPC.overlayDragEnd, (e) => {
    if (!isTrustedSender(e, ["overlay", "control"])) return;
    endOverlayDrag();
  });
  ipcMain.on(IPC.panicToggle, (e) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    togglePanicHide();
  });

  // ---- control -> overlay relay ----
  ipcMain.on(IPC.overlayPush, (e, payload: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    const valid = validateOverlaySyncPayload(payload);
    if (!valid) return;
    lastOverlayPayload = valid;
    const overlay = getOverlayWindow();
    if (overlay && !overlay.isDestroyed()) overlay.webContents.send(IPC.overlaySync, valid);
  });

  ipcMain.on(IPC.overlayRequestSync, (e) => {
    if (!isTrustedSender(e, ["overlay", "control"])) return;
    if (lastOverlayPayload && !e.sender.isDestroyed()) {
      e.sender.send(IPC.overlaySync, lastOverlayPayload);
    }
  });

  ipcMain.on(IPC.overlayTriggerAnswer, (e) => {
    if (!isTrustedSender(e, ["overlay", "control"])) return;
    const control = getControlWindow();
    if (control && !control.isDestroyed()) control.webContents.send(IPC.hotkeyAnswer);
  });

  // ---- app ----
  ipcMain.handle(IPC.appGetPlatform, (e) => {
    assertTrustedSender(e, ["control", "overlay"]);
    return getPlatformInfo();
  });
  ipcMain.handle(IPC.appGetPrivacyStatus, (e) => {
    assertTrustedSender(e, ["control", "overlay"]);
    return getPrivacyRuntimeStatus();
  });
  ipcMain.on(IPC.appShowControl, (e) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    showControlWindow();
  });
  ipcMain.on(IPC.appHideControl, (e) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    hideControlWindow();
  });
  ipcMain.on(IPC.appSetMainContentProtection, (e, enabled: unknown) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    const b = validateBooleanArg(enabled);
    if (b !== null) setMainWindowContentProtection(b);
  });
  ipcMain.on(IPC.openExternal, (e, url: unknown) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    if (isAllowedExternalUrl(url)) shell.openExternal((url as string).trim());
  });
  ipcMain.on(IPC.appQuit, (e) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    app.quit();
  });
}
