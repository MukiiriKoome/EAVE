import { readFileSync, statSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import {
  dialog,
  ipcMain,
  shell,
  app,
  BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from "electron";
import { MAX_CV_FILE_BYTES } from "@shared/cvImport";

/** Simple markdown-to-HTML conversion for CV content (subset for PDF generation). */
function markdownToHtml(markdown: string): string {
  let html = markdown
    // Escape HTML first
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    // Headings
    .replace(/^### (.*$)/gim, "<h3>$1</h3>")
    .replace(/^## (.*$)/gim, "<h2>$1</h2>")
    .replace(/^# (.*$)/gim, "<h1>$1</h1>")
    // Bold
    .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
    // Italic
    .replace(/\*(.*?)\*/g, "<em>$1</em>")
    // Inline code
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    // Code blocks
    .replace(/```([\s\S]*?)```/g, "<pre><code>$1</code></pre>")
    // Horizontal rule
    .replace(/^---$/gm, "<hr>")
    // Links
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    // Blockquotes
    .replace(/^> (.*$)/gim, "<blockquote>$1</blockquote>")
    // Unordered lists
    .replace(/^- (.*$)/gim, "<li>$1</li>")
    // Wrap consecutive <li> in <ul>
    .replace(/(<li>.*<\/li>\n?)+/g, (match) => `<ul>${match}</ul>`)
    // Paragraphs (double newline)
    .replace(/\n\n/g, "</p><p>")
    // Single newlines to <br>
    .replace(/\n/g, "<br>");

  // Wrap in paragraph tags if not already wrapped
  if (!html.startsWith("<h1") && !html.startsWith("<h2") && !html.startsWith("<h3") && !html.startsWith("<ul") && !html.startsWith("<blockquote") && !html.startsWith("<pre") && !html.startsWith("<hr")) {
    html = "<p>" + html + "</p>";
  }

  // Clean up empty paragraphs
  html = html.replace(/<p><\/p>/g, "").replace(/<p><br><\/p>/g, "");

  return html;
}
import { IPC, type OverlaySyncPayload } from "@shared/ipc";
import { sanitizeErrorText } from "@shared/feedback";
import {
  isAllowedExternalUrl,
  isValidLlmProvider,
  sanitizeSettingsPatch,
  validateBenchmarkRequest,
  validateBooleanArg,
  validateCareerExportPayload,
  validateCareerProfileSavePayload,
  validateCareerWorkflowPayload,
  validateCvBufferPayload,
  validateLlmRequest,
  validateOverlaySyncPayload,
  validateRollingSummaryRequest,
  validateSessionGeneration,
  validateSttRequest,
} from "@shared/ipcValidation";
import { extractResumeDocument } from "./documents/extractDocument";
import {
  getCareerProfile,
  registerCareerControlWindowResolver,
  registerCareerUserDataDirResolver,
  resetCareerProfile,
  saveCareerProfile,
} from "./careerStore";
import { runCareerWorkflowWithTransport } from "./llm/careerLlm";
import { safeSendToWebContents } from "./safeIpc";
import type { ApiKeyProvider } from "@shared/types";
import {
  getOverlayRendererSettings,
  getRendererSettings,
  getSettings,
  registerOverlayWindowResolver,
  resetSettings,
  saveSettings,
  setApiKey,
} from "./settings";
import {
  getCachedModelInfo,
  generateRollingSummary,
  listProviderModels,
  runProviderBenchmark,
  runProviderCompletion,
  streamAnswer,
  testLlmConnection,
} from "./llm";
import {
  clearDiagnosticsHistory,
  getDiagnosticsSnapshot,
  resetProviderHealthOnCredentialChange,
} from "./diagnostics";
import { createCloudSttCoordinator, transcribeCloud } from "./stt";
import { getPlatformInfo } from "./platform";
import { dispatchOverlayDragBy } from "./overlayBoundsPersistence";
import {
  applyClickThrough,
  applyHideFromDock,
  applyOverlayWorkspaceVisibility,
  beginOverlayDrag,
  broadcastPrivacyStatus,
  cancelOverlayBoundsPersistence,
  endOverlayDrag,
  getControlWindow,
  getOverlayWindow,
  getPrivacyRuntimeStatus,
  hideControlWindow,
  moveOverlayBy,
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
  { controller: AbortController; senderId: number; startedAt: number; sessionGeneration?: number }
>();
const activeSummaries = new Map<number, AbortController>();
const activeCareerWorkflows = new Map<string, AbortController>();
let latestCareerRequestId = "";
const senderSessionGeneration = new Map<number, number>();
const trackedSenders = new Set<number>();
const sttCoordinator = createCloudSttCoordinator({
  getSenderGeneration: (senderId) => senderSessionGeneration.get(senderId) ?? 0,
  runTranscribe: (req, signal) => transcribeCloud(req, signal),
});

function trackSenderGeneration(sender: WebContents, generation: number): void {
  const currentGen = senderSessionGeneration.get(sender.id) ?? 0;
  senderSessionGeneration.set(sender.id, Math.max(currentGen, generation));
  if (!trackedSenders.has(sender.id)) {
    trackedSenders.add(sender.id);
    sender.once("destroyed", () => {
      sttCoordinator.invalidateSender(sender.id);
      senderSessionGeneration.delete(sender.id);
      trackedSenders.delete(sender.id);
    });
  }
}
let benchmarkController: AbortController | null = null;
let lastOverlayPayload: OverlaySyncPayload | null = null;
let latestOverlayGeneration = 0;
let ipcRegistered = false;

/** Aborts all active LLM streams, summary requests, cloud STT jobs, and benchmarks cleanly (e.g., on app shutdown). */
export function abortAllActiveLlmStreams(): void {
  sttCoordinator.abortAll();
  for (const [, entry] of activeLlm.entries()) {
    entry.controller.abort();
  }
  activeLlm.clear();
  for (const [, controller] of activeSummaries.entries()) {
    controller.abort();
  }
  activeSummaries.clear();
  for (const [, controller] of activeCareerWorkflows.entries()) {
    controller.abort();
  }
  activeCareerWorkflows.clear();
  benchmarkController?.abort();
  benchmarkController = null;
}

export function registerIpc(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;
  registerOverlayWindowResolver(getOverlayWindow);
  registerCareerControlWindowResolver(getControlWindow);
  registerCareerUserDataDirResolver(() => app.getPath("userData"));
  // ---- settings ----
  ipcMain.handle(IPC.settingsGet, (e) => {
    assertTrustedSender(e, ["control", "overlay"]);
    const overlayWc = getOverlayWindow()?.webContents;
    if (overlayWc && e.sender === overlayWc) {
      return getOverlayRendererSettings();
    }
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
    return isOverlay ? getOverlayRendererSettings() : saved;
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
    cancelOverlayBoundsPersistence();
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
  ipcMain.handle(IPC.sttTranscribe, async (e, req: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateSttRequest(req);
    if (!valid) {
      return { text: "", error: "Invalid audio transcription request." };
    }
    const sender = e.sender;
    if (valid.sessionGeneration !== undefined) {
      const currentGen = senderSessionGeneration.get(sender.id) ?? 0;
      if (valid.sessionGeneration < currentGen) {
        return { text: "", cancelled: true, error: "Cancelled" };
      }
      trackSenderGeneration(sender, valid.sessionGeneration);
    }
    const onDestroyed = (): void => {
      sttCoordinator.invalidateSender(sender.id);
    };
    sender.once("destroyed", onDestroyed);
    try {
      return await sttCoordinator.transcribe(sender.id, valid, () => !sender.isDestroyed());
    } finally {
      if (!sender.isDestroyed()) sender.removeListener("destroyed", onDestroyed);
    }
  });
  ipcMain.on(IPC.sttCancel, (e, requestId?: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    const id = typeof requestId === "string" ? requestId.trim() : undefined;
    sttCoordinator.cancel(e.sender.id, id || undefined);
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
    const currentGen = senderSessionGeneration.get(sender.id) ?? 0;
    const reqGen = validReq.sessionGeneration;
    if (reqGen !== undefined) {
      // Strictly reject requests from an invalidated/older session generation.
      if (reqGen < currentGen) return;
      trackSenderGeneration(sender, reqGen);
    }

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
      sessionGeneration: reqGen,
    });
    const isSessionValid = (): boolean => {
      if (controller.signal.aborted || sender.isDestroyed()) return false;
      if (reqGen === undefined) return true;
      return (senderSessionGeneration.get(sender.id) ?? 0) === reqGen;
    };
    const onDestroyed = (): void => controller.abort();
    sender.once("destroyed", onDestroyed);
    try {
      await streamAnswer(
        getSettings(),
        validReq,
        (delta) => {
          if (isSessionValid()) {
            safeSendToWebContents(sender, IPC.llmToken, { requestId: validReq.requestId, delta });
          }
        },
        controller.signal,
        isSessionValid,
      );
      if (isSessionValid()) {
        safeSendToWebContents(sender, IPC.llmEnd, { requestId: validReq.requestId });
      }
    } catch (err) {
      const message = sanitizeErrorText(err);
      const suppressed = controller.signal.aborted || !isSessionValid();
      if (!sender.isDestroyed()) {
        safeSendToWebContents(sender, IPC.llmEnd, {
          requestId: validReq.requestId,
          error: suppressed ? undefined : message,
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

  ipcMain.on(IPC.llmInvalidateSession, (e, generation: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    const validGen = validateSessionGeneration(generation);
    if (validGen === null) return;
    trackSenderGeneration(e.sender, validGen);
    sttCoordinator.invalidateSender(e.sender.id);
    for (const [id, entry] of activeLlm.entries()) {
      if (entry.senderId === e.sender.id) {
        entry.controller.abort();
        activeLlm.delete(id);
      }
    }
    const activeSummary = activeSummaries.get(e.sender.id);
    if (activeSummary) {
      activeSummary.abort();
      activeSummaries.delete(e.sender.id);
    }
    latestOverlayGeneration = Math.max(latestOverlayGeneration, validGen);
    lastOverlayPayload = null;
  });

  ipcMain.handle(IPC.llmSummarize, async (e, rawReq: unknown) => {
    assertTrustedSender(e, ["control"]);
    const validReq = validateRollingSummaryRequest(rawReq);
    if (!validReq) {
      return {
        ok: false,
        status: "unavailable",
        durationMs: 0,
        errorCategory: "unknown",
      };
    }

    const sender = e.sender;
    const currentGen = senderSessionGeneration.get(sender.id) ?? 0;
    if (validReq.sessionGeneration < currentGen) {
      return {
        ok: false,
        status: "unavailable",
        durationMs: 0,
        errorCategory: "cancelled",
      };
    }
    trackSenderGeneration(sender, validReq.sessionGeneration);

    // Abort only an older pending summary for this sender; never disturb live activeLlm streams.
    activeSummaries.get(sender.id)?.abort();
    const controller = new AbortController();
    activeSummaries.set(sender.id, controller);
    const onDestroyed = (): void => controller.abort();
    sender.once("destroyed", onDestroyed);

    try {
      const result = await generateRollingSummary(getSettings(), validReq, controller.signal);
      const stillCurrent =
        !controller.signal.aborted &&
        !sender.isDestroyed() &&
        (senderSessionGeneration.get(sender.id) ?? 0) <= validReq.sessionGeneration;
      if (!stillCurrent) {
        return {
          ok: false,
          status: "unavailable",
          durationMs: result.durationMs,
          errorCategory: "cancelled",
        };
      }
      return result;
    } finally {
      if (!sender.isDestroyed()) sender.removeListener("destroyed", onDestroyed);
      if (activeSummaries.get(sender.id) === controller) {
        activeSummaries.delete(sender.id);
      }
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
  ipcMain.on(IPC.overlayDragBy, (e, ...args: unknown[]) => {
    dispatchOverlayDragBy(isTrustedSender(e, ["overlay", "control"]), args, moveOverlayBy);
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
    if (valid.sessionGeneration !== undefined) {
      if (valid.sessionGeneration < latestOverlayGeneration) return;
      latestOverlayGeneration = valid.sessionGeneration;
    }
    lastOverlayPayload = valid;
    const overlay = getOverlayWindow();
    if (overlay && !overlay.isDestroyed()) {
      safeSendToWebContents(overlay.webContents, IPC.overlaySync, valid);
    }
  });

  ipcMain.on(IPC.overlayRequestSync, (e) => {
    if (!isTrustedSender(e, ["overlay", "control"])) return;
    if (lastOverlayPayload && !e.sender.isDestroyed()) {
      safeSendToWebContents(e.sender, IPC.overlaySync, lastOverlayPayload);
    }
  });

  ipcMain.on(IPC.overlayTriggerAnswer, (e) => {
    if (!isTrustedSender(e, ["overlay", "control"])) return;
    const control = getControlWindow();
    if (control && !control.isDestroyed()) {
      safeSendToWebContents(control.webContents, IPC.hotkeyAnswer);
    }
  });

  // ---- documents / CV extraction (control window ONLY — never exposed to overlay) ----
  ipcMain.handle(IPC.cvPickAndExtract, async (e) => {
    assertTrustedSender(e, ["control"]);
    const control = getControlWindow();
    const pickerOpts = {
      title: "Import CV or Resume",
      properties: ["openFile" as const],
      filters: [
        { name: "CV / Resume Documents", extensions: ["pdf", "docx", "txt"] },
        { name: "PDF Documents", extensions: ["pdf"] },
        { name: "Word Documents", extensions: ["docx"] },
        { name: "Plain Text", extensions: ["txt"] },
      ],
    };
    const picked = control
      ? await dialog.showOpenDialog(control, pickerOpts)
      : await dialog.showOpenDialog(pickerOpts);
    if (picked.canceled || picked.filePaths.length === 0) {
      return { cancelled: true };
    }
    const filePath = picked.filePaths[0];
    const fileName = basename(filePath);
    try {
      const stats = statSync(filePath);
      if (stats.size > MAX_CV_FILE_BYTES) {
        const limitMb = Math.round(MAX_CV_FILE_BYTES / (1024 * 1024));
        return {
          cancelled: false,
          fileName,
          result: {
            ok: false,
            fileName,
            format: "unknown",
            errorCode: "file-too-large",
            message: `"${fileName}" exceeds the ${limitMb} MB local import limit.`,
          },
        };
      }
      const buffer = readFileSync(filePath);
      const result = await extractResumeDocument({ fileName, buffer });
      return { cancelled: false, fileName, result };
    } catch (err) {
      return {
        cancelled: false,
        fileName,
        result: {
          ok: false,
          fileName,
          format: "unknown",
          errorCode: "extraction-failed",
          message: sanitizeErrorText(err) || `Could not read "${fileName}".`,
        },
      };
    }
  });

  ipcMain.handle(IPC.cvExtractBuffer, async (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    try {
      const valid = validateCvBufferPayload(raw);
      return await extractResumeDocument({
        fileName: valid.fileName,
        buffer: valid.data,
        mimeType: valid.mimeType,
      });
    } catch (err) {
      const safeName =
        typeof raw === "object" && raw !== null && typeof (raw as { fileName?: unknown }).fileName === "string"
          ? basename((raw as { fileName: string }).fileName) || "resume"
          : "resume";
      return {
        ok: false,
        fileName: safeName,
        format: "unknown",
        errorCode: "extraction-failed",
        message: sanitizeErrorText(err) || "Could not inspect the selected document.",
      };
    }
  });

  // ---- career intelligence (control window ONLY — never exposed to overlay) ----
  ipcMain.handle(IPC.careerGet, (e) => {
    assertTrustedSender(e, ["control"]);
    return getCareerProfile();
  });

  ipcMain.handle(IPC.careerSave, (e, next: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateCareerProfileSavePayload(next);
    return saveCareerProfile(valid);
  });

  ipcMain.handle(IPC.careerReset, (e) => {
    assertTrustedSender(e, ["control"]);
    return resetCareerProfile();
  });

  ipcMain.handle(IPC.careerRunWorkflow, async (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateCareerWorkflowPayload(raw);
    const prev = activeCareerWorkflows.get(valid.requestId);
    if (prev) prev.abort();

    const controller = new AbortController();
    activeCareerWorkflows.set(valid.requestId, controller);
    latestCareerRequestId = valid.requestId;

    const onDestroyed = (): void => controller.abort();
    e.sender.once("destroyed", onDestroyed);

    try {
      return await runCareerWorkflowWithTransport({
        settings: getSettings(),
        careerProfile: getCareerProfile(),
        request: valid,
        callerSignal: controller.signal,
        transport: (s, conv, maxTok, sig) =>
          runProviderCompletion(s, conv, maxTok, sig, 36_000, {
            requestId: valid.requestId,
            kind: "career",
            idleTimeoutMs: 35_000,
            totalTimeoutMs: 58_000,
          }),
        getModelInfo: getCachedModelInfo,
        isCurrentRequest: () =>
          !controller.signal.aborted &&
          !e.sender.isDestroyed() &&
          latestCareerRequestId === valid.requestId,
      });
    } finally {
      if (!e.sender.isDestroyed()) e.sender.removeListener("destroyed", onDestroyed);
      if (activeCareerWorkflows.get(valid.requestId) === controller) {
        activeCareerWorkflows.delete(valid.requestId);
      }
    }
  });

  ipcMain.on(IPC.careerCancelWorkflow, (e, requestId: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    if (typeof requestId !== "string") return;
    const trimmed = requestId.trim();
    if (!trimmed) return;
    const controller = activeCareerWorkflows.get(trimmed);
    if (controller) {
      controller.abort();
      activeCareerWorkflows.delete(trimmed);
    }
    if (latestCareerRequestId === trimmed) {
      latestCareerRequestId = "";
    }
  });

  ipcMain.handle(IPC.careerExportFile, async (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateCareerExportPayload(raw);
    const control = getControlWindow();

    // Handle PDF export using Electron's printToPDF
    if (valid.format === "pdf") {
      const saveOpts = {
        title: "Export Career Document as PDF",
        defaultPath: `${valid.suggestedName}.pdf`,
        filters: [{ name: "PDF Document", extensions: ["pdf"] }],
      };
      const chosen = control
        ? await dialog.showSaveDialog(control, saveOpts)
        : await dialog.showSaveDialog(saveOpts);
      if (chosen.canceled || !chosen.filePath) {
        return { cancelled: true };
      }

      try {
        // Create a hidden window to render the content for PDF generation
        const pdfWindow = new BrowserWindow({
          show: false,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
          },
        });

        const isFullHtmlDoc = /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(valid.content);
        let fullHtml: string;
        if (isFullHtmlDoc) {
          fullHtml = valid.content;
        } else {
          // Convert markdown to HTML for PDF rendering if needed
          let htmlContent = valid.content;
          if (valid.content.trim().startsWith("#") || valid.content.includes("##")) {
            htmlContent = markdownToHtml(valid.content);
          }

          fullHtml = `
          <!DOCTYPE html>
          <html>
            <head>
              <meta charset="UTF-8">
              <style>
                @page { margin: 20mm; size: A4; }
                body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 11pt; line-height: 1.6; color: #1a1a2e; max-width: 100%; margin: 0 auto; padding: 0; }
                h1 { font-size: 24pt; font-weight: 700; color: #1a1a2e; margin: 0 0 4pt 0; border-bottom: 2px solid #2563eb; padding-bottom: 4pt; }
                h2 { font-size: 16pt; font-weight: 600; color: #1a1a2e; margin: 16pt 0 6pt 0; border-bottom: 1px solid #e2e8f0; padding-bottom: 2pt; }
                h3 { font-size: 13pt; font-weight: 600; color: #334155; margin: 12pt 0 4pt 0; }
                p { margin: 0 0 8pt 0; text-align: justify; }
                ul { margin: 0 0 8pt 16pt; padding-left: 16pt; }
                li { margin: 2pt 0; }
                strong { font-weight: 600; }
                em { font-style: italic; }
                code { font-family: "SF Mono", "Fira Code", monospace; font-size: 0.9em; background: #f1f5f9; padding: 1px 4px; border-radius: 3px; }
                pre { background: #0f172a; color: #e2e8f0; padding: 12pt; border-radius: 6pt; overflow-x: auto; font-size: 9pt; }
                pre code { background: none; padding: 0; font-size: inherit; }
                blockquote { border-left: 3px solid #2563eb; padding-left: 12pt; margin: 8pt 0; color: #475569; font-style: italic; }
                hr { border: none; border-top: 1px solid #e2e8f0; margin: 16pt 0; }
                a { color: #2563eb; text-decoration: none; }
                a:hover { text-decoration: underline; }
                .contact-info { font-size: 10pt; color: #475569; margin-bottom: 12pt; }
                .section { page-break-inside: avoid; }
              </style>
            </head>
            <body>${htmlContent}</body>
          </html>
        `;
        }

        await pdfWindow.loadURL(`data:text/html,${encodeURIComponent(fullHtml)}`);

        // Wait for content to render
        await new Promise((resolve) => setTimeout(resolve, 500));

        const pdfBuffer = await pdfWindow.webContents.printToPDF({
          pageSize: "A4",
          margins: { top: 20, bottom: 20, left: 20, right: 20 },
          printBackground: true,
          preferCSSPageSize: true,
        });

        pdfWindow.destroy();
        writeFileSync(chosen.filePath, pdfBuffer);
        return { cancelled: false, fileName: basename(chosen.filePath) };
      } catch (err) {
        return {
          cancelled: false,
          error: sanitizeErrorText(err) || "Could not export PDF.",
        };
      }
    }

    // Original text-based formats (md, html, txt, json)
    const saveOpts = {
      title: "Export Career Document",
      defaultPath: `${valid.suggestedName}.${valid.format}`,
      filters: [
        {
          name:
            valid.format === "html"
              ? "HTML Document"
              : valid.format === "json"
                ? "JSON Backup"
                : valid.format === "txt"
                  ? "Plain Text"
                  : "Markdown Document",
          extensions: [valid.format],
        },
      ],
    };
    const chosen = control
      ? await dialog.showSaveDialog(control, saveOpts)
      : await dialog.showSaveDialog(saveOpts);
    if (chosen.canceled || !chosen.filePath) {
      return { cancelled: true };
    }
    try {
      writeFileSync(chosen.filePath, valid.content, "utf-8");
      return { cancelled: false, fileName: basename(chosen.filePath) };
    } catch (err) {
      return {
        cancelled: false,
        error: sanitizeErrorText(err) || "Could not export file to disk.",
      };
    }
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
