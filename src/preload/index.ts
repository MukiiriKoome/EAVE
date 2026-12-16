import { clipboard, contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { IPC, type AppWindowEvent, type OverlaySyncPayload } from "@shared/ipc";
import type { CareerProfileUnion } from "@shared/career";
import type { CvPickAndExtractResponse, DocumentExtractionResult } from "@shared/cvImport";
import type {
  CareerWorkflowApiRequest,
  CareerWorkflowApiResult,
  KeetApi,
} from "@shared/api";
import type {
  WhisperInstallProgress,
  WhisperTranscribeRequest,
} from "@shared/whisperModels";
import type {
  KokoroInstallProgress,
  TtsCloudSynthesizeRequest,
  TtsLocalNeuralSynthesizeRequest,
  TtsSpeakChunkRequest,
} from "@shared/tts";
import type {
  RendererSettings,
  SettingsPatch,
  ApiKeyProvider,
  LlmProviderId,
  LlmRequest,
  LlmStreamToken,
  LlmStreamEnd,
  SttTranscribeRequest,
  PrivacyRuntimeStatus,
  DiagnosticsSnapshot,
  BenchmarkRequest,
  RollingSummaryRequest,
  RollingSummaryResult,
  PersistedConversationSnapshot,
  ConversationThread,
} from "@shared/types";

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: KeetApi = {
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    set: (partial: SettingsPatch) => ipcRenderer.invoke(IPC.settingsSet, partial),
    setApiKey: (provider: ApiKeyProvider, value: string) =>
      ipcRenderer.invoke(IPC.settingsSetApiKey, provider, value),
    reset: () => ipcRenderer.invoke(IPC.settingsReset),
    clearLegacyCareer: () => ipcRenderer.invoke(IPC.settingsClearLegacyCareer),
    onChanged: (cb) => subscribe<RendererSettings>(IPC.settingsChanged, cb),
  },
  stt: {
    transcribe: (req: SttTranscribeRequest) => ipcRenderer.invoke(IPC.sttTranscribe, req),
    cancel: (requestId?: string) => ipcRenderer.send(IPC.sttCancel, requestId),
  },
  whisper: {
    getStatus: (modelId?: string) => ipcRenderer.invoke(IPC.whisperGetStatus, modelId),
    install: (modelId?: string) => ipcRenderer.invoke(IPC.whisperInstall, modelId),
    cancelInstall: () => ipcRenderer.send(IPC.whisperCancelInstall),
    verify: (modelId?: string) => ipcRenderer.invoke(IPC.whisperVerify, modelId),
    deleteModel: (modelId: string) => ipcRenderer.invoke(IPC.whisperDeleteModel, modelId),
    warmup: (modelId?: string) => ipcRenderer.invoke(IPC.whisperWarmup, modelId),
    transcribe: (req: WhisperTranscribeRequest) => ipcRenderer.invoke(IPC.whisperTranscribe, req),
    cancelTranscribe: (requestId?: string) => ipcRenderer.send(IPC.whisperCancelTranscribe, requestId),
    onProgress: (cb) => subscribe<WhisperInstallProgress>(IPC.whisperProgress, cb),
  },
  tts: {
    getStatus: () => ipcRenderer.invoke(IPC.ttsGetStatus),
    speakChunk: (req: TtsSpeakChunkRequest) => ipcRenderer.invoke(IPC.ttsSpeakChunk, req),
    stopSystem: () => ipcRenderer.send(IPC.ttsStopSystem),
    synthesizeCloud: (req: TtsCloudSynthesizeRequest) =>
      ipcRenderer.invoke(IPC.ttsSynthesizeCloud, req),
    cancelCloud: (requestId?: string) => ipcRenderer.send(IPC.ttsCancelCloud, requestId),
    kokoroGetStatus: () => ipcRenderer.invoke(IPC.ttsKokoroGetStatus),
    kokoroInstall: () => ipcRenderer.invoke(IPC.ttsKokoroInstall),
    kokoroCancelInstall: () => ipcRenderer.send(IPC.ttsKokoroCancelInstall),
    kokoroVerify: () => ipcRenderer.invoke(IPC.ttsKokoroVerify),
    kokoroDeleteModel: () => ipcRenderer.invoke(IPC.ttsKokoroDeleteModel),
    synthesizeKokoro: (req: TtsLocalNeuralSynthesizeRequest) =>
      ipcRenderer.invoke(IPC.ttsSynthesizeKokoro, req),
    cancelKokoro: (requestId?: string) => ipcRenderer.send(IPC.ttsCancelKokoro, requestId),
    onKokoroProgress: (cb) => subscribe<KokoroInstallProgress>(IPC.ttsKokoroProgress, cb),
  },
  llm: {
    start: (req: LlmRequest) => ipcRenderer.send(IPC.llmStart, req),
    cancel: (requestId: string) => ipcRenderer.send(IPC.llmCancel, requestId),
    invalidateSession: (sessionGeneration: number) =>
      ipcRenderer.send(IPC.llmInvalidateSession, sessionGeneration),
    summarize: (req: RollingSummaryRequest): Promise<RollingSummaryResult> =>
      ipcRenderer.invoke(IPC.llmSummarize, req),
    test: (provider?: LlmProviderId, model?: string) =>
      ipcRenderer.invoke(IPC.llmTest, provider, model),
    listModels: (provider: LlmProviderId, forceRefresh?: boolean) =>
      ipcRenderer.invoke(IPC.llmListModels, provider, forceRefresh),
    onToken: (cb) => subscribe<LlmStreamToken>(IPC.llmToken, cb),
    onEnd: (cb) => subscribe<LlmStreamEnd>(IPC.llmEnd, cb),
  },
  diagnostics: {
    get: () => ipcRenderer.invoke(IPC.diagnosticsGet),
    clear: () => ipcRenderer.invoke(IPC.diagnosticsClear),
    runBenchmark: (req: BenchmarkRequest) => ipcRenderer.invoke(IPC.diagnosticsRunBenchmark, req),
    cancelBenchmark: () => ipcRenderer.send(IPC.diagnosticsCancelBenchmark),
    onUpdated: (cb) => subscribe<DiagnosticsSnapshot>(IPC.diagnosticsUpdated, cb),
  },
  overlay: {
    toggle: () => ipcRenderer.send(IPC.overlayToggle),
    setVisible: (visible: boolean) => ipcRenderer.send(IPC.overlaySetVisible, visible),
    setClickThrough: (enabled: boolean) => ipcRenderer.send(IPC.overlaySetClickThrough, enabled),
    setContentProtection: (enabled: boolean) =>
      ipcRenderer.send(IPC.overlaySetContentProtection, enabled),
    setFocusable: (focusable: boolean) => ipcRenderer.send(IPC.overlaySetFocusable, focusable),
    setHideFromDock: (hidden: boolean) => ipcRenderer.send(IPC.overlaySetHideFromDock, hidden),
    setVisibleOnAllWorkspaces: (enabled: boolean) =>
      ipcRenderer.send(IPC.overlaySetVisibleOnAllWorkspaces, enabled),
    dragStart: () => ipcRenderer.send(IPC.overlayDragStart),
    dragMove: () => ipcRenderer.send(IPC.overlayDragMove),
    dragEnd: () => ipcRenderer.send(IPC.overlayDragEnd),
    dragBy: (dx: number, dy: number) => ipcRenderer.send(IPC.overlayDragBy, dx, dy),
    push: (payload: OverlaySyncPayload) => ipcRenderer.send(IPC.overlayPush, payload),
    requestSync: () => ipcRenderer.send(IPC.overlayRequestSync),
    triggerAnswer: () => ipcRenderer.send(IPC.overlayTriggerAnswer),
    onSync: (cb) => subscribe<OverlaySyncPayload>(IPC.overlaySync, cb),
  },
  hotkeys: {
    onAnswer: (cb) => subscribe<void>(IPC.hotkeyAnswer, () => cb()),
  },
  documents: {
    pickAndExtract: (): Promise<CvPickAndExtractResponse> =>
      ipcRenderer.invoke(IPC.cvPickAndExtract),
    extractBuffer: (req): Promise<DocumentExtractionResult> =>
      ipcRenderer.invoke(IPC.cvExtractBuffer, req),
    preserveOriginal: (req) => ipcRenderer.invoke(IPC.documentsPreserveOriginal, req),
    openOriginal: (req) => ipcRenderer.invoke(IPC.documentsOpenOriginal, req),
    readOriginalPreview: (req) => ipcRenderer.invoke(IPC.documentsReadOriginalPreview, req),
    deleteOriginal: (storedFileId) => ipcRenderer.invoke(IPC.documentsDeleteOriginal, storedFileId),
    resumeStagedImport: (stagingId) => ipcRenderer.invoke(IPC.documentsResumeStagedImport, stagingId),
  },
  career: {
    get: (): Promise<CareerProfileUnion> => ipcRenderer.invoke(IPC.careerGet),
    save: (profile: CareerProfileUnion): Promise<CareerProfileUnion> =>
      ipcRenderer.invoke(IPC.careerSave, profile),
    reset: (): Promise<CareerProfileUnion> => ipcRenderer.invoke(IPC.careerReset),
    onChanged: (cb) => subscribe<CareerProfileUnion>(IPC.careerChanged, cb),
    getRecovery: () => ipcRenderer.invoke(IPC.careerGetRecovery),
    saveUnsavedDraft: (draft) => ipcRenderer.invoke(IPC.careerSaveUnsavedDraft, draft),
    clearUnsavedDraft: (draftId) => ipcRenderer.invoke(IPC.careerClearUnsavedDraft, draftId),
    savePendingImport: (pending) => ipcRenderer.invoke(IPC.careerSavePendingImport, pending),
    clearPendingImport: () => ipcRenderer.invoke(IPC.careerClearPendingImport),
    runWorkflow: (req: CareerWorkflowApiRequest): Promise<CareerWorkflowApiResult> =>
      ipcRenderer.invoke(IPC.careerRunWorkflow, req),
    cancelWorkflow: (requestId: string) => ipcRenderer.send(IPC.careerCancelWorkflow, requestId),
    exportFile: (req) => ipcRenderer.invoke(IPC.careerExportFile, req),
    printCv: (html) => ipcRenderer.invoke(IPC.careerPrintCv, html),
    exportArchive: () => ipcRenderer.invoke(IPC.careerExportArchive),
    inspectBackupFile: () => ipcRenderer.invoke(IPC.careerInspectBackup),
    inspectBackupBuffer: (req) => ipcRenderer.invoke(IPC.careerInspectBackupBuffer, req),
    confirmRestore: (inspectionId) => ipcRenderer.invoke(IPC.careerConfirmRestore, inspectionId),
    migrateLegacySettings: () => ipcRenderer.invoke(IPC.careerMigrateLegacy),
  },
  interview: {
    saveConfig: (config) => ipcRenderer.invoke(IPC.interviewSaveConfig, config),
    deleteConfig: (configId) => ipcRenderer.invoke(IPC.interviewDeleteConfig, configId),
    deleteSession: (sessionId) => ipcRenderer.invoke(IPC.interviewDeleteSession, sessionId),
    start: (req) => ipcRenderer.invoke(IPC.interviewStart, req),
    submitAnswer: (req) => ipcRenderer.invoke(IPC.interviewSubmitAnswer, req),
    pause: (req) => ipcRenderer.invoke(IPC.interviewPause, req),
    resume: (req) => ipcRenderer.invoke(IPC.interviewResume, req),
    end: (req) => ipcRenderer.invoke(IPC.interviewEnd, req),
    cancel: (requestId) => ipcRenderer.send(IPC.interviewCancel, requestId),
  },
  liveInterview: {
    upsertSession: (record) => ipcRenderer.invoke(IPC.liveInterviewUpsertSession, record),
    deleteSession: (sessionId) => ipcRenderer.invoke(IPC.liveInterviewDeleteSession, sessionId),
  },
  conversation: {
    get: () => ipcRenderer.invoke(IPC.conversationGet),
    save: (snapshot: PersistedConversationSnapshot) =>
      ipcRenderer.invoke(IPC.conversationSave, snapshot),
    clear: () => ipcRenderer.invoke(IPC.conversationClear),
    list: () => ipcRenderer.invoke(IPC.conversationList),
    getThread: (threadId: string) => ipcRenderer.invoke(IPC.conversationGetThread, threadId),
    saveThread: (thread: ConversationThread, opts?: { setActive?: boolean }) =>
      ipcRenderer.invoke(IPC.conversationSaveThread, thread, opts),
    renameThread: (threadId: string, title: string) =>
      ipcRenderer.invoke(IPC.conversationRenameThread, threadId, title),
    pinThread: (threadId: string, pinned: boolean) =>
      ipcRenderer.invoke(IPC.conversationPinThread, threadId, pinned),
    deleteThread: (threadId: string) => ipcRenderer.invoke(IPC.conversationDeleteThread, threadId),
    setActive: (threadId: string | null) => ipcRenderer.invoke(IPC.conversationSetActive, threadId),
  },
  app: {
    getPlatform: () => ipcRenderer.invoke(IPC.appGetPlatform),
    getPrivacyStatus: () => ipcRenderer.invoke(IPC.appGetPrivacyStatus),
    onPrivacyStatusChanged: (cb) => subscribe<PrivacyRuntimeStatus>(IPC.appPrivacyStatusChanged, cb),
    showControl: () => ipcRenderer.send(IPC.appShowControl),
    hideControl: () => ipcRenderer.send(IPC.appHideControl),
    setMainContentProtection: (enabled: boolean) =>
      ipcRenderer.send(IPC.appSetMainContentProtection, enabled),
    panicToggle: () => ipcRenderer.send(IPC.panicToggle),
    quit: () => ipcRenderer.send(IPC.appQuit),
    dismissBackupNotice: () => ipcRenderer.invoke(IPC.appDismissBackupNotice),
    eraseAllData: () => ipcRenderer.invoke(IPC.appEraseAllData),
    openExternal: (url: string) => ipcRenderer.send(IPC.openExternal, url),
    copyText: (text: string) => clipboard.writeText(text),
    onWindowEvent: (cb) => subscribe<AppWindowEvent>(IPC.appWindowEvent, cb),
  },
};

contextBridge.exposeInMainWorld("keet", api);
