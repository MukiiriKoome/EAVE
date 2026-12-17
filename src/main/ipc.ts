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
import {
  escapeHtml,
  exportResumeToAtsBodyHtml,
} from "@shared/careerLocalAnalysis";
import { isMasterProfile, normalizeMasterProfile } from "@shared/career";
import { createInterviewConfig, type InterviewConfig } from "@shared/interview";
import {
  evaluateCloudSttExternalConsent,
  evaluateRollingSummaryExternalConsent,
} from "@shared/liveInterviewContext";
import { MAX_CV_FILE_BYTES } from "@shared/cvImport";
import { IPC, type OverlaySyncPayload } from "@shared/ipc";
import { CategorizedStreamError, sanitizeErrorText } from "@shared/feedback";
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
  validateInterviewConfigPayload,
  validateLiveInterviewSessionRecordPayload,
  validateLlmRequest,
  validateOpenOriginalPayload,
  validateOptionalDraftIdPayload,
  validateOverlaySyncPayload,
  validatePendingCvImportPayload,
  validatePersistedConversationPayload,
  validatePreserveOriginalPayload,
  validateRollingSummaryRequest,
  validateSessionGeneration,
  validateSessionRecordIdPayload,
  validateStagingIdPayload,
  validateStoredOriginalId,
  validateSttRequest,
  validateLocalWhisperTranscribeRequest,
  validateTtsCloudSynthesizeRequest,
  validateTtsKokoroSynthesizeRequest,
  validateTtsSpeakChunkRequest,
  validateUnsavedCvDraftPayload,
  validateWhisperModelId,
} from "@shared/ipcValidation";
import { extractResumeDocument } from "./documents/extractDocument";
import { createInterviewIpcCoordinator } from "./interviewEngine";
import {
  buildCompleteCareerArchive,
  commitStagedBackupRestore,
  inspectAndStageCareerBackup,
  MAX_CAREER_ARCHIVE_BYTES,
} from "./documents/careerArchive";
import {
  commitOriginalDocument,
  deleteOriginalDocument,
  readOriginalDocumentPreviewPayload,
  readOriginalDocumentPreviewText,
  readStagedOriginalDocument,
  registerOriginalDocumentsUserDataDirResolver,
  resolveSafeOriginalDocumentPath,
  stageOriginalDocument,
} from "./documents/originalDocuments";
import {
  clearAllCareerRecoveryInStore,
  clearPendingCvImportInStore,
  clearUnsavedCvDraftInStore,
  readCareerRecoveryState,
  registerCareerRecoveryUserDataDirResolver,
  savePendingCvImportInStore,
  saveUnsavedCvDraftInStore,
} from "./careerRecoveryStore";
import {
  clearCareerBackupRecoveryNotice,
  deleteLiveInterviewSessionInStore,
  deletePracticeSessionInStore,
  getCareerProfile,
  hasCareerBackupRecoveryNotice,
  migrateLegacySettingsIntoCareerStore,
  recoverActiveSessionsInStore,
  registerCareerControlWindowResolver,
  registerCareerUserDataDirResolver,
  resetCareerProfile,
  saveCareerProfile,
  upsertLiveInterviewSessionInStore,
} from "./careerStore";
import {
  clearPersistedConversation,
  deleteConversationThread,
  getConversationThread,
  listConversationThreads,
  loadPersistedConversation,
  registerConversationUserDataDirResolver,
  renameConversationThread,
  saveConversationThread,
  savePersistedConversation,
  setActiveConversationThread,
  setConversationThreadPinned,
} from "./conversationStore";
import { runCareerWorkflowWithTransport } from "./llm/careerLlm";
import { safeSendToWebContents } from "./safeIpc";
import type { ApiKeyProvider } from "@shared/types";
import {
  clearLegacyCareerFieldsFromSettings,
  dismissSettingsBackupRecoveryNotice,
  eraseAllSettingsFiles,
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
  eraseDiagnosticsFile,
  getDiagnosticsSnapshot,
  resetProviderHealthOnCredentialChange,
} from "./diagnostics";
import { createCloudSttCoordinator, transcribeCloud } from "./stt";
import { localWhisperManager, registerWhisperUserDataDirResolver } from "./stt/localWhisperManager";
import { mainTtsService } from "./tts";
import { localKokoroManager, registerKokoroUserDataDirResolver } from "./tts/localKokoroManager";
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
  registerOverlayShowSyncHook,
  resetOverlayWindowBoundsToDefault,
  setMainWindowContentProtection,
  setOverlayContentProtection,
  setOverlayFocusable,
  setOverlayVisible,
  setOverlayVisibleOnAllWorkspaces,
  showControlWindow,
  toggleOverlay,
  togglePanicHide,
  trackAuxWindow,
} from "./windows";

type SenderRole = "control" | "overlay";

const VALID_KEY_PROVIDERS = new Set<ApiKeyProvider>([
  "anthropic",
  "openai",
  "gemini",
  "groq",
  "fireworks",
  "nvidia",
  "deepgram",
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
const knownSenders = new Map<number, WebContents>();
const trackedSenders = new Set<number>();
const sttCoordinator = createCloudSttCoordinator({
  getSenderGeneration: (senderId) => senderSessionGeneration.get(senderId) ?? 0,
  runTranscribe: (req, signal) => transcribeCloud(req, signal),
});

function ensureSenderLifecycle(sender: WebContents): void {
  knownSenders.set(sender.id, sender);
  if (!trackedSenders.has(sender.id)) {
    trackedSenders.add(sender.id);
    sender.once("destroyed", () => {
      sttCoordinator.invalidateSender(sender.id);
      interviewCoordinator.invalidateSender(sender.id);
      localWhisperManager.cancelTranscribe();
      mainTtsService.abortAll();
      senderSessionGeneration.delete(sender.id);
      knownSenders.delete(sender.id);
      trackedSenders.delete(sender.id);
    });
  }
}

function trackSenderGeneration(sender: WebContents, generation: number): void {
  ensureSenderLifecycle(sender);
  const currentGen = senderSessionGeneration.get(sender.id) ?? 0;
  senderSessionGeneration.set(sender.id, Math.max(currentGen, generation));
}

const interviewCoordinator = createInterviewIpcCoordinator({
  getSenderGeneration: (senderId) => senderSessionGeneration.get(senderId) ?? 0,
  trackSenderGeneration: (senderId, generation) => {
    const sender = knownSenders.get(senderId);
    if (sender) {
      trackSenderGeneration(sender, generation);
    } else {
      const currentGen = senderSessionGeneration.get(senderId) ?? 0;
      senderSessionGeneration.set(senderId, Math.max(currentGen, generation));
    }
  },
  getCareerProfile,
  saveCareerProfile,
  getSettings,
  getModelInfo: getCachedModelInfo,
  runTransport: (s, conv, maxTok, sig, meta) =>
    runProviderCompletion(s, conv, maxTok, sig, 36_000, {
      requestId: meta.requestId,
      kind: "career",
      idleTimeoutMs: 35_000,
      totalTimeoutMs: meta.totalTimeoutMs,
    }),
});
let benchmarkController: AbortController | null = null;
let lastOverlayPayload: OverlaySyncPayload | null = null;
let latestOverlayGeneration = 0;
let ipcRegistered = false;

/** Aborts all active LLM streams, summary requests, cloud STT jobs, interview requests, and benchmarks cleanly (e.g., on app shutdown). */
export function abortAllActiveLlmStreams(): void {
  sttCoordinator.abortAll();
  localWhisperManager.shutdown();
  mainTtsService.abortAll();
  interviewCoordinator.abortAll();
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

const EXPORT_HTML_CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">`;

function hardenExportHtmlWithCsp(html: string): string {
  if (/http-equiv=["']Content-Security-Policy["']/i.test(html)) {
    return html;
  }
  if (/<head[\s>]/i.test(html)) {
    return html.replace(/<head([\s>])/i, `<head$1${EXPORT_HTML_CSP}`);
  }
  return `${EXPORT_HTML_CSP}${html}`;
}

export function registerIpc(): void {
  if (ipcRegistered) return;
  ipcRegistered = true;
  registerOverlayWindowResolver(getOverlayWindow);
  registerOverlayShowSyncHook(() => {
    const overlay = getOverlayWindow();
    if (overlay && !overlay.isDestroyed() && overlay.isVisible() && lastOverlayPayload) {
      safeSendToWebContents(overlay.webContents, IPC.overlaySync, lastOverlayPayload);
    }
  });
  registerCareerControlWindowResolver(getControlWindow);
  registerCareerUserDataDirResolver(() => app.getPath("userData"));
  registerCareerRecoveryUserDataDirResolver(() => app.getPath("userData"));
  registerOriginalDocumentsUserDataDirResolver(() => app.getPath("userData"));
  registerConversationUserDataDirResolver(() => app.getPath("userData"));
  registerWhisperUserDataDirResolver(() => app.getPath("userData"));
  registerKokoroUserDataDirResolver(() => app.getPath("userData"));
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
    if (sanitized.endpoints?.nvidiaBaseUrl !== undefined) {
      resetProviderHealthOnCredentialChange("nvidia", getSettings());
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
    resetOverlayWindowBoundsToDefault();
    applyClickThrough(next.overlay.clickThrough);
    reapplyAllProtection();
    setOverlayFocusable(!next.overlay.neverStealFocus);
    applyHideFromDock(next.overlay.hideFromDock);
    applyOverlayWorkspaceVisibility();
    clearDiagnosticsHistory(getSettings());
    return next;
  });
  ipcMain.handle(IPC.settingsClearLegacyCareer, (e) => {
    assertTrustedSender(e, ["control"]);
    return clearLegacyCareerFieldsFromSettings();
  });

  // ---- cloud STT (single utterance) ----
  ipcMain.handle(IPC.sttTranscribe, async (e, req: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateSttRequest(req);
    if (!valid) {
      return { text: "", error: "Invalid audio transcription request." };
    }
    const sttConsent = evaluateCloudSttExternalConsent(getSettings(), getCareerProfile(), valid);
    if (sttConsent.action === "block") {
      return { text: "", error: sttConsent.message };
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

  // ---- local Whisper lifecycle & transcription (control window only) ----
  ipcMain.handle(IPC.whisperGetStatus, (e, modelId?: unknown) => {
    assertTrustedSender(e, ["control"]);
    const requested =
      typeof modelId === "string" && modelId.trim()
        ? validateWhisperModelId(modelId) ?? getSettings().stt.model
        : getSettings().stt.model;
    return localWhisperManager.getStatus(requested);
  });

  ipcMain.handle(IPC.whisperInstall, async (e, modelId?: unknown) => {
    assertTrustedSender(e, ["control"]);
    const target =
      typeof modelId === "string" && modelId.trim()
        ? validateWhisperModelId(modelId)
        : getSettings().stt.model;
    if (typeof modelId === "string" && modelId.trim() && !target) {
      return {
        ok: false,
        status: localWhisperManager.getStatus(getSettings().stt.model),
        error: "Unsupported Whisper model selected.",
      };
    }
    const sender = e.sender;
    return localWhisperManager.installModel(target || undefined, (progress) => {
      if (!sender.isDestroyed()) {
        safeSendToWebContents(sender, IPC.whisperProgress, progress);
      }
    });
  });

  ipcMain.on(IPC.whisperCancelInstall, (e) => {
    if (!isTrustedSender(e, ["control"])) return;
    localWhisperManager.cancelInstall();
  });

  ipcMain.handle(IPC.whisperVerify, (e, modelId?: unknown) => {
    assertTrustedSender(e, ["control"]);
    const target =
      typeof modelId === "string" && modelId.trim()
        ? validateWhisperModelId(modelId)
        : getSettings().stt.model;
    if (typeof modelId === "string" && modelId.trim() && !target) {
      return {
        ok: false,
        status: localWhisperManager.getStatus(getSettings().stt.model),
        error: "Unsupported Whisper model selected.",
      };
    }
    return localWhisperManager.verifyModel(target || undefined);
  });

  ipcMain.handle(IPC.whisperDeleteModel, (e, modelId: unknown) => {
    assertTrustedSender(e, ["control"]);
    const target = validateWhisperModelId(modelId);
    if (!target) {
      return {
        ok: false,
        status: localWhisperManager.getStatus(getSettings().stt.model),
        error: "Invalid Whisper model identifier.",
      };
    }
    return localWhisperManager.deleteModel(target);
  });

  ipcMain.handle(IPC.whisperWarmup, (e, modelId?: unknown) => {
    assertTrustedSender(e, ["control"]);
    const target =
      typeof modelId === "string" && modelId.trim()
        ? validateWhisperModelId(modelId) ?? getSettings().stt.model
        : getSettings().stt.model;
    return localWhisperManager.warmup(target);
  });

  ipcMain.handle(IPC.whisperTranscribe, async (e, req: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateLocalWhisperTranscribeRequest(req);
    if (!valid) {
      return { text: "", error: "Invalid local speech transcription request." };
    }
    const sender = e.sender;
    if (valid.sessionGeneration !== undefined) {
      const currentGen = senderSessionGeneration.get(sender.id) ?? 0;
      if (valid.sessionGeneration < currentGen) {
        return { text: "", cancelled: true, error: "Cancelled" };
      }
      trackSenderGeneration(sender, valid.sessionGeneration);
    }
    const controller = new AbortController();
    const onDestroyed = (): void => controller.abort();
    sender.once("destroyed", onDestroyed);
    try {
      const res = await localWhisperManager.transcribe({
        model: valid.model,
        language: valid.language,
        audioBytes: valid.audio,
        requestId: valid.requestId,
        externalSignal: controller.signal,
      });
      if (
        valid.sessionGeneration !== undefined &&
        valid.sessionGeneration < (senderSessionGeneration.get(sender.id) ?? 0)
      ) {
        return { text: "", cancelled: true, error: "Cancelled" };
      }
      return res;
    } finally {
      if (!sender.isDestroyed()) sender.removeListener("destroyed", onDestroyed);
    }
  });

  ipcMain.on(IPC.whisperCancelTranscribe, (e, requestId?: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    const id = typeof requestId === "string" ? requestId.trim() : undefined;
    localWhisperManager.cancelTranscribe(id || undefined);
  });

  // ---- text-to-speech (control window only) ----
  ipcMain.handle(IPC.ttsGetStatus, (e) => {
    assertTrustedSender(e, ["control"]);
    return mainTtsService.getStatus(getSettings(), getCareerProfile());
  });

  ipcMain.handle(IPC.ttsSpeakChunk, async (e, rawReq: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateTtsSpeakChunkRequest(rawReq);
    if (!valid) {
      return { ok: false, error: "Invalid text-to-speech playback request." };
    }
    const sender = e.sender;
    const controller = new AbortController();
    const onDestroyed = (): void => controller.abort();
    sender.once("destroyed", onDestroyed);
    try {
      return await mainTtsService.speakSystemChunk(valid, controller.signal);
    } finally {
      if (!sender.isDestroyed()) sender.removeListener("destroyed", onDestroyed);
    }
  });

  ipcMain.on(IPC.ttsStopSystem, (e) => {
    if (!isTrustedSender(e, ["control"])) return;
    mainTtsService.stopSystemSpeech();
  });

  ipcMain.handle(IPC.ttsSynthesizeCloud, async (e, rawReq: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateTtsCloudSynthesizeRequest(rawReq);
    if (!valid) {
      return { ok: false, errorCode: "unknown", error: "Invalid cloud speech synthesis request." };
    }
    const sender = e.sender;
    const controller = new AbortController();
    const onDestroyed = (): void => controller.abort();
    sender.once("destroyed", onDestroyed);
    try {
      return await mainTtsService.synthesizeCloudChunk(
        valid,
        getSettings(),
        getCareerProfile(),
        controller.signal,
      );
    } finally {
      if (!sender.isDestroyed()) sender.removeListener("destroyed", onDestroyed);
    }
  });

  ipcMain.on(IPC.ttsCancelCloud, (e, requestId?: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    const id = typeof requestId === "string" ? requestId.trim() : undefined;
    mainTtsService.cancelCloud(id || undefined);
  });

  ipcMain.handle(IPC.ttsKokoroGetStatus, (e) => {
    assertTrustedSender(e, ["control"]);
    return localKokoroManager.getStatus();
  });

  ipcMain.handle(IPC.ttsKokoroInstall, async (e) => {
    assertTrustedSender(e, ["control"]);
    const sender = e.sender;
    return localKokoroManager.install((progress) => {
      if (!sender.isDestroyed()) {
        safeSendToWebContents(sender, IPC.ttsKokoroProgress, progress);
      }
    });
  });

  ipcMain.on(IPC.ttsKokoroCancelInstall, (e) => {
    if (!isTrustedSender(e, ["control"])) return;
    localKokoroManager.cancelInstall();
  });

  ipcMain.handle(IPC.ttsKokoroVerify, (e) => {
    assertTrustedSender(e, ["control"]);
    return localKokoroManager.verify();
  });

  ipcMain.handle(IPC.ttsKokoroDeleteModel, (e) => {
    assertTrustedSender(e, ["control"]);
    return localKokoroManager.deleteModel();
  });

  ipcMain.handle(IPC.ttsSynthesizeKokoro, async (e, rawReq: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateTtsKokoroSynthesizeRequest(rawReq);
    if (!valid) {
      return { ok: false, errorCode: "unknown", error: "Invalid Kokoro speech synthesis request." };
    }
    const sender = e.sender;
    const controller = new AbortController();
    const onDestroyed = (): void => controller.abort();
    sender.once("destroyed", onDestroyed);
    try {
      return await localKokoroManager.synthesize(valid, controller.signal);
    } finally {
      if (!sender.isDestroyed()) sender.removeListener("destroyed", onDestroyed);
    }
  });

  ipcMain.on(IPC.ttsCancelKokoro, (e, requestId?: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    const id = typeof requestId === "string" ? requestId.trim() : undefined;
    localKokoroManager.cancelSynthesize(id || undefined);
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
    if (!validReq) {
      if (req && typeof req === "object" && !Array.isArray(req)) {
        const rawReqId = (req as { requestId?: unknown }).requestId;
        if (typeof rawReqId === "string" && rawReqId.trim().length > 0 && rawReqId.trim().length <= 128) {
          safeSendToWebContents(e.sender, IPC.llmEnd, {
            requestId: rawReqId.trim(),
            error: "Request could not be sent (message or context exceeds size limits).",
            errorCategory: "context-length",
          });
        }
      }
      return;
    }

    const sender: WebContents = e.sender;
    const currentGen = senderSessionGeneration.get(sender.id) ?? 0;
    const reqGen = validReq.sessionGeneration;
    if (reqGen !== undefined) {
      // Strictly reject requests from an invalidated/older session generation,
      // while notifying the sender so the UI never remains stuck in Thinking...
      if (reqGen < currentGen) {
        safeSendToWebContents(sender, IPC.llmEnd, {
          requestId: validReq.requestId,
          cancelled: true,
        });
        return;
      }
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
      const contextStatus = await streamAnswer(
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
        safeSendToWebContents(sender, IPC.llmEnd, {
          requestId: validReq.requestId,
          contextStatus,
        });
      } else if (!sender.isDestroyed()) {
        safeSendToWebContents(sender, IPC.llmEnd, {
          requestId: validReq.requestId,
          cancelled: true,
        });
      }
    } catch (err) {
      const message = sanitizeErrorText(err);
      const errorCategory = err instanceof CategorizedStreamError ? err.category : undefined;
      const suppressed = controller.signal.aborted || !isSessionValid();
      if (!sender.isDestroyed()) {
        safeSendToWebContents(sender, IPC.llmEnd, {
          requestId: validReq.requestId,
          ...(suppressed
            ? { cancelled: true }
            : {
                error: message,
                ...(errorCategory ? { errorCategory } : {}),
              }),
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
    interviewCoordinator.invalidateSender(e.sender.id);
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

    const summaryConsent = evaluateRollingSummaryExternalConsent(
      getSettings(),
      getCareerProfile(),
      validReq,
    );
    if (summaryConsent.action === "block") {
      return {
        ok: false,
        status: "unavailable",
        durationMs: 0,
        errorCategory: "consent-required",
      };
    }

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
    if (!isTrustedSender(e, ["control"])) return;
    const b = validateBooleanArg(enabled);
    if (b !== null) setOverlayContentProtection(b);
  });
  ipcMain.on(IPC.overlaySetFocusable, (e, focusable: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    const b = validateBooleanArg(focusable);
    if (b !== null) setOverlayFocusable(b);
  });
  ipcMain.on(IPC.overlaySetHideFromDock, (e, hidden: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    const b = validateBooleanArg(hidden);
    if (b !== null) applyHideFromDock(b);
  });
  ipcMain.on(IPC.overlaySetVisibleOnAllWorkspaces, (e, enabled: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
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
    if (overlay && !overlay.isDestroyed() && overlay.isVisible()) {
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
      if (result.ok) {
        const staged = stageOriginalDocument({ fileName: result.fileName, format: result.format, buffer });
        return {
          cancelled: false,
          fileName,
          result: { ...result, ...staged },
        };
      }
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
      const result = await extractResumeDocument({
        fileName: valid.fileName,
        buffer: valid.data,
        mimeType: valid.mimeType,
      });
      if (result.ok) {
        const staged = stageOriginalDocument({
          fileName: result.fileName,
          format: result.format,
          buffer: valid.data,
        });
        return { ...result, ...staged };
      }
      return result;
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

  ipcMain.handle(IPC.documentsPreserveOriginal, (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    try {
      const valid = validatePreserveOriginalPayload(raw);
      const preserved = commitOriginalDocument(valid);
      return {
        ok: true,
        storedFileId: preserved.storedFileId,
        sha256: preserved.sha256,
        byteSize: preserved.byteSize,
      };
    } catch (err) {
      return {
        ok: false,
        error: sanitizeErrorText(err) || "Could not preserve the original CV file.",
      };
    }
  });

  ipcMain.handle(IPC.documentsOpenOriginal, async (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    try {
      const valid = validateOpenOriginalPayload(raw);
      const safePath = valid.storedFileId
        ? resolveSafeOriginalDocumentPath(valid.storedFileId)
        : null;

      if (safePath && valid.openExternally) {
        const errMsg = await shell.openPath(safePath);
        if (errMsg) return { ok: false, error: sanitizeErrorText(errMsg) || "Could not open file externally." };
        return { ok: true };
      }

      if (safePath && valid.format === "pdf") {
        const viewer = new BrowserWindow({
          title: `Original CV — ${valid.fileName}`,
          width: 920,
          height: 780,
          autoHideMenuBar: true,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            plugins: true,
          },
        });
        trackAuxWindow(viewer);
        viewer.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        viewer.webContents.on("will-navigate", (ev) => {
          ev.preventDefault();
        });
        await viewer.loadFile(safePath);
        return { ok: true };
      }

      const textContent =
        (valid.storedFileId ? readOriginalDocumentPreviewText(valid.storedFileId) : null) ??
        valid.fallbackExcerpt ??
        "";
      if (!textContent.trim()) {
        return {
          ok: false,
          error: "Original document binary is unavailable on disk. Re-import the file to store a permanent read-only copy.",
        };
      }

      const notice = !safePath
        ? "Original binary bytes were not saved for this earlier import. Displaying preserved read-only extracted text."
        : `Read-only copy of original ${valid.format.toUpperCase()} document (${valid.fileName}).`;
      const viewerHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(valid.fileName)}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f1117; color: #f1f5f9; }
  header { padding: 12px 20px; border-bottom: 1px solid #2a2f3d; background: #161a24; font-size: 13px; color: #cbd5e1; }
  main { max-width: 860px; margin: 24px auto; padding: 0 24px 40px; }
  pre { white-space: pre-wrap; word-break: break-word; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 1.6; background: #181c28; padding: 20px; border-radius: 10px; border: 1px solid #2a2f3d; }
</style>
</head>
<body>
  <header><strong>${escapeHtml(valid.fileName)}</strong> &middot; ${escapeHtml(notice)}</header>
  <main><pre>${escapeHtml(textContent)}</pre></main>
</body>
</html>`;
      const viewer = new BrowserWindow({
        title: `Original Document — ${valid.fileName}`,
        width: 860,
        height: 740,
        autoHideMenuBar: true,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          javascript: false,
        },
      });
      trackAuxWindow(viewer);
      viewer.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      viewer.webContents.on("will-navigate", (ev) => {
        ev.preventDefault();
      });
      await viewer.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(hardenExportHtmlWithCsp(viewerHtml))}`);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: sanitizeErrorText(err) || "Could not open original document.",
      };
    }
  });

  ipcMain.handle(IPC.documentsReadOriginalPreview, (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    try {
      const valid = validateOpenOriginalPayload(raw);
      return readOriginalDocumentPreviewPayload(valid);
    } catch (err) {
      return {
        ok: false,
        format: "pdf" as const,
        fileName: "document",
        binaryAvailable: false,
        error: sanitizeErrorText(err) || "Could not load original document preview.",
      };
    }
  });

  ipcMain.handle(IPC.documentsDeleteOriginal, (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    const storedFileId = validateStoredOriginalId(raw);
    const current = getCareerProfile();
    const stillReferenced =
      isMasterProfile(current) &&
      current.sourceDocuments.some((d) => d.storedFileId === storedFileId);
    if (!stillReferenced) {
      deleteOriginalDocument(storedFileId);
    }
    return { ok: true };
  });

  ipcMain.handle(IPC.documentsResumeStagedImport, async (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    try {
      const stagingId = validateStagingIdPayload(raw);
      const staged = readStagedOriginalDocument(stagingId);
      if (!staged) {
        return {
          ok: false,
          fileName: "resume",
          format: "unknown",
          errorCode: "extraction-failed",
          message:
            "The staged file for that interrupted import is no longer available on disk. Select the file again to continue.",
        };
      }
      const result = await extractResumeDocument({
        fileName: staged.fileName,
        buffer: staged.buffer,
      });
      if (result.ok) {
        return {
          ...result,
          stagingId: staged.stagingId,
          sha256: staged.sha256,
          byteSize: staged.byteSize,
        };
      }
      return result;
    } catch (err) {
      return {
        ok: false,
        fileName: "resume",
        format: "unknown",
        errorCode: "extraction-failed",
        message: sanitizeErrorText(err) || "Could not resume the staged CV import.",
      };
    }
  });

  // ---- career intelligence (control window ONLY — never exposed to overlay) ----
  // Run safe, idempotent additive migration once on startup so live interviews immediately see legacy profile records.
  try {
    migrateLegacySettingsIntoCareerStore(getSettings());
    recoverActiveSessionsInStore();
  } catch (err) {
    console.warn(
      "[career] Startup legacy settings migration skipped:",
      sanitizeErrorText(err) || "unknown error",
    );
  }

  ipcMain.handle(IPC.careerGet, (e) => {
    assertTrustedSender(e, ["control"]);
    const migrated = migrateLegacySettingsIntoCareerStore(getSettings());
    return migrated.career;
  });

  ipcMain.handle(IPC.careerMigrateLegacy, (e) => {
    assertTrustedSender(e, ["control"]);
    return migrateLegacySettingsIntoCareerStore(getSettings());
  });

  ipcMain.handle(IPC.careerSave, (e, next: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateCareerProfileSavePayload(next);
    return saveCareerProfile(valid);
  });

  ipcMain.handle(IPC.careerReset, (e) => {
    assertTrustedSender(e, ["control"]);
    clearAllCareerRecoveryInStore();
    return resetCareerProfile();
  });

  ipcMain.handle(IPC.careerGetRecovery, (e) => {
    assertTrustedSender(e, ["control"]);
    return {
      ...readCareerRecoveryState(),
      careerRecoveredFromBackup: hasCareerBackupRecoveryNotice(),
    };
  });

  ipcMain.handle(IPC.careerSaveUnsavedDraft, (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateUnsavedCvDraftPayload(raw);
    return saveUnsavedCvDraftInStore(valid);
  });

  ipcMain.handle(IPC.careerClearUnsavedDraft, (e, rawDraftId: unknown) => {
    assertTrustedSender(e, ["control"]);
    const expectedDraftId = validateOptionalDraftIdPayload(rawDraftId);
    return clearUnsavedCvDraftInStore(expectedDraftId);
  });

  ipcMain.handle(IPC.careerSavePendingImport, (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validatePendingCvImportPayload(raw);
    return savePendingCvImportInStore(valid);
  });

  ipcMain.handle(IPC.careerClearPendingImport, (e) => {
    assertTrustedSender(e, ["control"]);
    return clearPendingCvImportInStore();
  });

  ipcMain.handle(IPC.careerExportArchive, async (e) => {
    assertTrustedSender(e, ["control"]);
    const control = getControlWindow();
    const saveOpts = {
      title: "Export Complete Career Archive",
      defaultPath: "eave-career-archive.zip",
      filters: [{ name: "Eave Career Archive (.zip)", extensions: ["zip"] }],
    };
    const chosen = control
      ? await dialog.showSaveDialog(control, saveOpts)
      : await dialog.showSaveDialog(saveOpts);
    if (chosen.canceled || !chosen.filePath) {
      return { cancelled: true };
    }
    try {
      const built = buildCompleteCareerArchive(getCareerProfile());
      writeFileSync(chosen.filePath, built.archiveBuffer);
      return {
        cancelled: false,
        fileName: basename(chosen.filePath),
        bundledOriginalsCount: built.bundledOriginalsCount,
        missingOriginals: built.missingOriginals,
      };
    } catch (err) {
      return {
        cancelled: false,
        error: sanitizeErrorText(err) || "Could not create Career Archive.",
      };
    }
  });

  ipcMain.handle(IPC.careerInspectBackup, async (e) => {
    assertTrustedSender(e, ["control"]);
    const control = getControlWindow();
    const openOpts = {
      title: "Select Career Backup (.zip or .json)",
      properties: ["openFile" as const],
      filters: [
        { name: "Career Backups (.zip, .json)", extensions: ["zip", "json"] },
        { name: "Complete Career Archive (.zip)", extensions: ["zip"] },
        { name: "Portable Career JSON (.json)", extensions: ["json"] },
      ],
    };
    const picked = control
      ? await dialog.showOpenDialog(control, openOpts)
      : await dialog.showOpenDialog(openOpts);
    if (picked.canceled || picked.filePaths.length === 0) {
      return { cancelled: true };
    }
    const filePath = picked.filePaths[0];
    const fileName = basename(filePath);
    try {
      const stats = statSync(filePath);
      if (stats.size > MAX_CAREER_ARCHIVE_BYTES) {
        return {
          cancelled: false,
          inspection: {
            ok: false,
            kind: fileName.toLowerCase().endsWith(".zip") ? "archive" : "json",
            fileName,
            error: "Backup file exceeds the 64 MB safety limit.",
            warnings: [],
            hashMismatches: [],
            missingOriginals: [],
            isOlderThanCurrent: false,
            currentUpdatedAt: getCareerProfile().updatedAt,
            hasExistingCareerData: true,
          },
        };
      }
      const buffer = readFileSync(filePath);
      const res = inspectAndStageCareerBackup({
        fileName,
        buffer,
        currentCareer: getCareerProfile(),
      });
      return { cancelled: false, ...res };
    } catch (err) {
      return {
        cancelled: false,
        inspection: {
          ok: false,
          kind: fileName.toLowerCase().endsWith(".zip") ? "archive" : "json",
          fileName,
          error: sanitizeErrorText(err) || "Could not read selected backup file.",
          warnings: [],
          hashMismatches: [],
          missingOriginals: [],
          isOlderThanCurrent: false,
          currentUpdatedAt: getCareerProfile().updatedAt,
          hasExistingCareerData: true,
        },
      };
    }
  });

  ipcMain.handle(IPC.careerInspectBackupBuffer, (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    const currentCareer = getCareerProfile();
    if (
      !raw ||
      typeof raw !== "object" ||
      typeof (raw as { fileName?: unknown }).fileName !== "string"
    ) {
      return {
        inspection: {
          ok: false,
          kind: "json" as const,
          error: "Invalid backup upload payload.",
          warnings: [],
          hashMismatches: [],
          missingOriginals: [],
          isOlderThanCurrent: false,
          currentUpdatedAt: currentCareer.updatedAt,
          hasExistingCareerData: true,
        },
      };
    }
    const fileName = basename((raw as { fileName: string }).fileName.trim()) || "backup";
    const dataRaw = (raw as { data?: unknown }).data;
    const buffer =
      dataRaw instanceof Uint8Array
        ? Buffer.from(dataRaw)
        : dataRaw instanceof ArrayBuffer
          ? Buffer.from(dataRaw)
          : ArrayBuffer.isView(dataRaw)
            ? Buffer.from(dataRaw.buffer, dataRaw.byteOffset, dataRaw.byteLength)
            : null;
    if (!buffer || buffer.byteLength === 0 || buffer.byteLength > MAX_CAREER_ARCHIVE_BYTES) {
      return {
        inspection: {
          ok: false,
          kind: fileName.toLowerCase().endsWith(".zip") ? ("archive" as const) : ("json" as const),
          fileName,
          error: "Backup file is empty or exceeds the 64 MB safety limit.",
          warnings: [],
          hashMismatches: [],
          missingOriginals: [],
          isOlderThanCurrent: false,
          currentUpdatedAt: currentCareer.updatedAt,
          hasExistingCareerData: true,
        },
      };
    }
    return inspectAndStageCareerBackup({
      fileName,
      buffer,
      currentCareer,
    });
  });

  ipcMain.handle(IPC.careerConfirmRestore, (e, inspectionId: unknown) => {
    assertTrustedSender(e, ["control"]);
    if (typeof inspectionId !== "string" || !inspectionId.trim()) {
      throw new Error("Missing backup review handle.");
    }
    const restored = commitStagedBackupRestore(inspectionId.trim(), (next) =>
      saveCareerProfile(next),
    );
    clearAllCareerRecoveryInStore();
    return restored;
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

  // ---- structured interview simulator (control window ONLY — never overlay) ----
  ipcMain.handle(IPC.interviewSaveConfig, (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validateInterviewConfigPayload(raw) as Partial<InterviewConfig>;
    const current = getCareerProfile();
    if (!isMasterProfile(current)) {
      throw new Error("Interview configurations require Career v2 storage.");
    }
    const now = Date.now();
    const existing = valid.id
      ? (current.interviewConfigs ?? []).find((c) => c.id === valid.id)
      : undefined;
    const savedCfg = createInterviewConfig(
      {
        ...(existing ?? {}),
        ...valid,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      },
      now,
    );
    const next = normalizeMasterProfile({
      ...current,
      updatedAt: now,
      interviewConfigs: [
        savedCfg,
        ...(current.interviewConfigs ?? []).filter((c) => c.id !== savedCfg.id),
      ].slice(0, 30),
    });
    return saveCareerProfile(next);
  });

  ipcMain.handle(IPC.interviewDeleteConfig, (e, rawId: unknown) => {
    assertTrustedSender(e, ["control"]);
    if (typeof rawId !== "string" || !rawId.trim()) {
      throw new Error("Invalid interview configuration ID.");
    }
    const current = getCareerProfile();
    if (!isMasterProfile(current)) return current;
    const next = normalizeMasterProfile({
      ...current,
      updatedAt: Date.now(),
      interviewConfigs: (current.interviewConfigs ?? []).filter((c) => c.id !== rawId.trim()),
    });
    return saveCareerProfile(next);
  });

  ipcMain.handle(IPC.interviewDeleteSession, (e, rawId: unknown) => {
    assertTrustedSender(e, ["control"]);
    const sessionId = validateSessionRecordIdPayload(rawId);
    return deletePracticeSessionInStore(sessionId);
  });

  ipcMain.handle(IPC.liveInterviewUpsertSession, (e, rawRecord: unknown) => {
    assertTrustedSender(e, ["control"]);
    const record = validateLiveInterviewSessionRecordPayload(rawRecord);
    return upsertLiveInterviewSessionInStore(record);
  });

  ipcMain.handle(IPC.liveInterviewDeleteSession, (e, rawId: unknown) => {
    assertTrustedSender(e, ["control"]);
    const sessionId = validateSessionRecordIdPayload(rawId);
    return deleteLiveInterviewSessionInStore(sessionId);
  });

  ipcMain.handle(IPC.interviewStart, async (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    ensureSenderLifecycle(e.sender);
    return interviewCoordinator.start(e.sender.id, raw, () => !e.sender.isDestroyed());
  });

  ipcMain.handle(IPC.interviewSubmitAnswer, async (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    ensureSenderLifecycle(e.sender);
    return interviewCoordinator.submitAnswer(e.sender.id, raw, () => !e.sender.isDestroyed());
  });

  ipcMain.handle(IPC.interviewPause, (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    ensureSenderLifecycle(e.sender);
    return interviewCoordinator.pause(e.sender.id, raw);
  });

  ipcMain.handle(IPC.interviewResume, (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    ensureSenderLifecycle(e.sender);
    return interviewCoordinator.resume(e.sender.id, raw);
  });

  ipcMain.handle(IPC.interviewEnd, async (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    ensureSenderLifecycle(e.sender);
    return interviewCoordinator.end(e.sender.id, raw, () => !e.sender.isDestroyed());
  });

  ipcMain.on(IPC.interviewCancel, (e, rawRequestId: unknown) => {
    if (!isTrustedSender(e, ["control"])) return;
    if (typeof rawRequestId !== "string" || !rawRequestId.trim()) return;
    interviewCoordinator.cancel(e.sender.id, rawRequestId.trim());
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

      let pdfWindow: BrowserWindow | null = null;
      try {
        // Create a hidden window to render the content for PDF generation
        pdfWindow = new BrowserWindow({
          show: false,
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            javascript: false,
          },
        });
        pdfWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
        pdfWindow.webContents.on("will-navigate", (ev) => {
          ev.preventDefault();
        });

        const isFullHtmlDoc = /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(valid.content);
        let fullHtml: string;
        if (isFullHtmlDoc) {
          fullHtml = valid.content;
        } else {
          const bodyHtml = exportResumeToAtsBodyHtml(valid.content);
          fullHtml = `
          <!DOCTYPE html>
          <html>
            <head>
              <meta charset="UTF-8">
              <title>${escapeHtml(valid.suggestedName)}</title>
              <style>
                :root {
                  --cv-pdf-bg: #ffffff;
                  --cv-pdf-ink: #111827;
                  --cv-pdf-muted: #4b5563;
                  --cv-pdf-rule: #d1d5db;
                  --cv-pdf-accent: #1d4ed8;
                  --cv-pdf-font: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", sans-serif;
                }
                @page { margin: 18mm; size: A4; }
                body { font-family: var(--cv-pdf-font); background: var(--cv-pdf-bg); color: var(--cv-pdf-ink); font-size: 10.5pt; line-height: 1.5; max-width: 100%; margin: 0; padding: 0; overflow-wrap: anywhere; }
                h1 { font-size: 18pt; font-weight: 700; color: var(--cv-pdf-ink); margin: 0 0 4pt 0; padding-bottom: 4pt; }
                h2 { font-size: 11.5pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--cv-pdf-ink); margin: 14pt 0 6pt 0; border-bottom: 1px solid var(--cv-pdf-rule); padding-bottom: 2pt; page-break-after: avoid; break-after: avoid; }
                h3 { font-size: 10.5pt; font-weight: 600; color: var(--cv-pdf-ink); margin: 10pt 0 3pt 0; page-break-after: avoid; break-after: avoid; }
                h3.eave-cv-role-row { display: flex; align-items: baseline; justify-content: space-between; gap: 10pt; flex-wrap: wrap; }
                .eave-cv-role-date { font-size: 9.5pt; font-weight: 500; color: var(--cv-pdf-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
                p { margin: 0 0 6pt 0; }
                ul, ol { margin: 0 0 8pt 16pt; padding-left: 14pt; }
                li { margin: 2pt 0; break-inside: avoid; }
                strong { font-weight: 600; }
                a { color: var(--cv-pdf-accent); text-decoration: none; }
                code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; background: #f3f4f6; padding: 1pt 3pt; border-radius: 2pt; }
                hr { border: none; border-top: 1px solid var(--cv-pdf-rule); margin: 10pt 0; }
                table { width: 100%; border-collapse: collapse; margin: 6pt 0 10pt; font-size: 9.5pt; }
                th, td { border: 1px solid var(--cv-pdf-rule); padding: 4pt 6pt; text-align: left; vertical-align: top; }
                th { background: #f9fafb; font-weight: 600; }
                tr { break-inside: avoid; }
              </style>
            </head>
            <body>${bodyHtml}</body>
          </html>
        `;
        }

        await pdfWindow.loadURL(
          `data:text/html;charset=utf-8,${encodeURIComponent(hardenExportHtmlWithCsp(fullHtml))}`,
        );
        await new Promise((resolve) => setTimeout(resolve, 120));

        // Electron `printToPDF` expects margins in inches; CSS `@page { margin: 18mm; size: A4; }`
        // defines the print margins when `preferCSSPageSize: true` is enabled.
        const pdfBuffer = await pdfWindow.webContents.printToPDF({
          pageSize: "A4",
          margins: { top: 0, bottom: 0, left: 0, right: 0 },
          printBackground: true,
          preferCSSPageSize: true,
        });

        writeFileSync(chosen.filePath, pdfBuffer);
        return { cancelled: false, fileName: basename(chosen.filePath) };
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        return {
          cancelled: false,
          error:
            code === "EACCES" || code === "EROFS" || code === "EPERM"
              ? "Cannot write the PDF to that folder because the location is read-only. Choose a writable folder."
              : "Could not generate or save the PDF file. Try another destination folder or export as HTML/Markdown.",
        };
      } finally {
        if (pdfWindow && !pdfWindow.isDestroyed()) {
          pdfWindow.destroy();
        }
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

  ipcMain.handle(IPC.careerPrintCv, async (e, rawHtml: unknown) => {
    assertTrustedSender(e, ["control"]);
    if (typeof rawHtml !== "string" || !rawHtml.trim() || rawHtml.length > 2_000_000) {
      return { ok: false, error: "Invalid printable CV content." };
    }
    let printWindow: BrowserWindow | null = null;
    try {
      printWindow = new BrowserWindow({
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          javascript: false,
        },
      });
      printWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      printWindow.webContents.on("will-navigate", (ev) => {
        ev.preventDefault();
      });
      await printWindow.loadURL(
        `data:text/html;charset=utf-8,${encodeURIComponent(hardenExportHtmlWithCsp(rawHtml))}`,
      );
      await new Promise((resolve) => setTimeout(resolve, 120));

      const printed = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
        if (!printWindow || printWindow.isDestroyed()) {
          resolve({ ok: false, error: "Print window closed before printing." });
          return;
        }
        printWindow.webContents.print(
          { silent: false, printBackground: true },
          (success, failureReason) => {
            if (success) {
              resolve({ ok: true });
            } else {
              resolve({
                ok: false,
                error:
                  failureReason && failureReason !== "cancelled"
                    ? sanitizeErrorText(failureReason)
                    : undefined,
              });
            }
          },
        );
      });
      return printed;
    } catch (err) {
      return {
        ok: false,
        error: sanitizeErrorText(err) || "Could not open the system print dialog.",
      };
    } finally {
      if (printWindow && !printWindow.isDestroyed()) {
        printWindow.destroy();
      }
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
    if (!isTrustedSender(e, ["control"])) return;
    const b = validateBooleanArg(enabled);
    if (b !== null) setMainWindowContentProtection(b);
  });
  ipcMain.on(IPC.openExternal, (e, url: unknown) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    if (isAllowedExternalUrl(url)) shell.openExternal((url as string).trim());
  });
  ipcMain.handle(IPC.appDismissBackupNotice, (e) => {
    assertTrustedSender(e, ["control"]);
    clearCareerBackupRecoveryNotice();
    return dismissSettingsBackupRecoveryNotice();
  });
  ipcMain.handle(IPC.appEraseAllData, (e) => {
    assertTrustedSender(e, ["control"]);
    abortAllActiveLlmStreams();
    localWhisperManager.eraseAllModels();
    localKokoroManager.eraseAllModels();
    mainTtsService.abortAll();
    cancelOverlayBoundsPersistence();
    resetCareerProfile();
    clearAllCareerRecoveryInStore();
    clearPersistedConversation();
    eraseDiagnosticsFile();
    const fresh = eraseAllSettingsFiles();
    resetOverlayWindowBoundsToDefault();
    return fresh;
  });
  ipcMain.on(IPC.appQuit, (e) => {
    if (!isTrustedSender(e, ["control", "overlay"])) return;
    app.quit();
  });

  // ---- local general conversation history ----
  ipcMain.handle(IPC.conversationGet, (e) => {
    assertTrustedSender(e, ["control"]);
    return loadPersistedConversation();
  });
  ipcMain.handle(IPC.conversationSave, (e, raw: unknown) => {
    assertTrustedSender(e, ["control"]);
    const valid = validatePersistedConversationPayload(raw);
    return savePersistedConversation(valid);
  });
  ipcMain.handle(IPC.conversationClear, (e) => {
    assertTrustedSender(e, ["control"]);
    clearPersistedConversation();
  });
  ipcMain.handle(IPC.conversationList, (e) => {
    assertTrustedSender(e, ["control"]);
    return listConversationThreads();
  });
  ipcMain.handle(IPC.conversationGetThread, (e, threadId: unknown) => {
    assertTrustedSender(e, ["control"]);
    if (typeof threadId !== "string" || !threadId.trim()) return null;
    return getConversationThread(threadId.trim());
  });
  ipcMain.handle(IPC.conversationSaveThread, (e, raw: unknown, opts: unknown) => {
    assertTrustedSender(e, ["control"]);
    const setActive =
      opts && typeof opts === "object" && (opts as { setActive?: unknown }).setActive === false
        ? false
        : true;
    return saveConversationThread(raw, { setActive });
  });
  ipcMain.handle(IPC.conversationRenameThread, (e, threadId: unknown, title: unknown) => {
    assertTrustedSender(e, ["control"]);
    if (typeof threadId !== "string" || typeof title !== "string") return null;
    return renameConversationThread(threadId.trim(), title);
  });
  ipcMain.handle(IPC.conversationPinThread, (e, threadId: unknown, pinned: unknown) => {
    assertTrustedSender(e, ["control"]);
    if (typeof threadId !== "string" || typeof pinned !== "boolean") return null;
    return setConversationThreadPinned(threadId.trim(), pinned);
  });
  ipcMain.handle(IPC.conversationDeleteThread, (e, threadId: unknown) => {
    assertTrustedSender(e, ["control"]);
    if (typeof threadId !== "string" || !threadId.trim()) {
      return listConversationThreads();
    }
    return deleteConversationThread(threadId.trim());
  });
  ipcMain.handle(IPC.conversationSetActive, (e, threadId: unknown) => {
    assertTrustedSender(e, ["control"]);
    const id = typeof threadId === "string" && threadId.trim() ? threadId.trim() : null;
    return setActiveConversationThread(id);
  });
}
