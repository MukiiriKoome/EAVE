import type {
  RendererSettings,
  SettingsPatch,
  ApiKeyProvider,
  LlmProviderId,
  LlmRequest,
  LlmStreamToken,
  LlmStreamEnd,
  ModelDiscoveryResult,
  SttTranscribeRequest,
  SttTranscribeResult,
  TestConnectionResult,
  PlatformInfo,
  PrivacyRuntimeStatus,
  DiagnosticsSnapshot,
  BenchmarkRequest,
  BenchmarkRunRecord,
  ConversationThread,
  ConversationThreadSummary,
  RollingSummaryRequest,
  RollingSummaryResult,
  PersistedConversationSnapshot,
} from "./types";
import type { CareerProfileUnion, LiveInterviewSessionRecord } from "./career";
import type {
  CareerWorkflowId,
  ParsedWorkflowOutput,
  RefinementScope,
  RefinementValidationAudit,
} from "./careerWorkflows";
import type { InterviewConfig, InterviewSession } from "./interview";
import type { LegacyCareerMigrationReport } from "./legacyMigration";
import type {
  CareerRecoveryState,
  PendingCvImportState,
  UnsavedCvDraftState,
} from "./careerLifecycle";
import type {
  CvDocumentFormat,
  CvPickAndExtractResponse,
  DocumentExtractionResult,
} from "./cvImport";
import type { AppWindowEvent, OverlaySyncPayload } from "./ipc";
import type {
  LocalWhisperStatus,
  WhisperInstallProgress,
  WhisperOperationResult,
  WhisperTranscribeRequest,
  WhisperTranscribeResult,
} from "./whisperModels";
import type {
  KokoroInstallProgress,
  KokoroOperationResult,
  KokoroStatus,
  TtsCloudSynthesizeRequest,
  TtsCloudSynthesizeResult,
  TtsLocalNeuralSynthesizeRequest,
  TtsSpeakChunkRequest,
  TtsSpeakChunkResult,
  TtsStatus,
} from "./tts";

export interface CareerWorkflowApiRequest {
  requestId: string;
  workflowId: CareerWorkflowId;
  activeResumeMarkdown?: string;
  jobDescriptionText?: string;
  targetRole?: string;
  targetCompany?: string;
  targetCountryOrMarket?: string;
  userInstructions?: string;
  extraInput?: string;
  targetVersionId?: string;
  targetVersionName?: string;
  refinementScope?: RefinementScope;
  userConfirmedExternalSend?: boolean;
}

export type CareerWorkflowApiResult =
  | {
      ok: true;
      requestId: string;
      workflowId: CareerWorkflowId;
      provider: LlmProviderId;
      model: string;
      output: ParsedWorkflowOutput;
      skillUsed?: {
        skillId: string;
        source: "local-skill-file" | "bundled-skill-spec";
        resolvedFrom: string;
      };
      validationAudit?: RefinementValidationAudit;
      estimatedInputTokens: number;
      budgetWarnings: string[];
      durationMs: number;
    }
  | {
      ok: false;
      requestId: string;
      workflowId: CareerWorkflowId;
      provider: LlmProviderId;
      model: string;
      errorCode: string;
      message: string;
      durationMs: number;
    };

export interface CareerBackupInspection {
  ok: boolean;
  kind: "json" | "archive";
  fileName?: string;
  error?: string;
  profileSummary?: {
    fullName: string;
    headline: string;
    updatedAt: number;
    experienceCount: number;
    skillsCount: number;
    draftCount: number;
    originalsMetadataCount: number;
    originalsBundledCount: number;
    verifiedOriginalsCount: number;
    interviewConfigCount?: number;
    practiceSessionCount?: number;
    liveSessionCount?: number;
    liveRecapCount?: number;
  };
  warnings: string[];
  hashMismatches: string[];
  missingOriginals: string[];
  conflictingCvIds?: string[];
  conflictingSessionIds?: string[];
  isOlderThanCurrent: boolean;
  currentUpdatedAt: number;
  hasExistingCareerData: boolean;
}

/** The typed surface exposed to the renderer as `window.eave` (via preload). */
export interface EaveApi {
  settings: {
    get: () => Promise<RendererSettings>;
    set: (partial: SettingsPatch) => Promise<RendererSettings>;
    setApiKey: (provider: ApiKeyProvider, value: string) => Promise<RendererSettings>;
    reset: () => Promise<RendererSettings>;
    clearLegacyCareer: () => Promise<RendererSettings>;
    onChanged: (cb: (s: RendererSettings) => void) => () => void;
  };
  stt: {
    transcribe: (req: SttTranscribeRequest) => Promise<SttTranscribeResult>;
    cancel: (requestId?: string) => void;
  };
  whisper: {
    getStatus: (modelId?: string) => Promise<LocalWhisperStatus>;
    install: (modelId?: string) => Promise<WhisperOperationResult>;
    cancelInstall: () => void;
    verify: (modelId?: string) => Promise<WhisperOperationResult>;
    deleteModel: (modelId: string) => Promise<WhisperOperationResult>;
    warmup: (modelId?: string) => Promise<WhisperOperationResult>;
    transcribe: (req: WhisperTranscribeRequest) => Promise<WhisperTranscribeResult>;
    cancelTranscribe: (requestId?: string) => void;
    onProgress: (cb: (progress: WhisperInstallProgress) => void) => () => void;
  };
  tts: {
    getStatus: () => Promise<TtsStatus>;
    speakChunk: (req: TtsSpeakChunkRequest) => Promise<TtsSpeakChunkResult>;
    stopSystem: () => void;
    synthesizeCloud: (req: TtsCloudSynthesizeRequest) => Promise<TtsCloudSynthesizeResult>;
    cancelCloud: (requestId?: string) => void;
    kokoroGetStatus: () => Promise<KokoroStatus>;
    kokoroInstall: () => Promise<KokoroOperationResult>;
    kokoroCancelInstall: () => void;
    kokoroVerify: () => Promise<KokoroOperationResult>;
    kokoroDeleteModel: () => Promise<KokoroOperationResult>;
    synthesizeKokoro: (req: TtsLocalNeuralSynthesizeRequest) => Promise<TtsCloudSynthesizeResult>;
    cancelKokoro: (requestId?: string) => void;
    onKokoroProgress: (cb: (progress: KokoroInstallProgress) => void) => () => void;
  };
  llm: {
    start: (req: LlmRequest) => void;
    cancel: (requestId: string) => void;
    invalidateSession: (sessionGeneration: number) => void;
    summarize: (req: RollingSummaryRequest) => Promise<RollingSummaryResult>;
    test: (provider?: LlmProviderId, model?: string) => Promise<TestConnectionResult>;
    listModels: (provider: LlmProviderId, forceRefresh?: boolean) => Promise<ModelDiscoveryResult>;
    onToken: (cb: (t: LlmStreamToken) => void) => () => void;
    onEnd: (cb: (e: LlmStreamEnd) => void) => () => void;
  };
  diagnostics: {
    get: () => Promise<DiagnosticsSnapshot>;
    clear: () => Promise<DiagnosticsSnapshot>;
    runBenchmark: (req: BenchmarkRequest) => Promise<BenchmarkRunRecord>;
    cancelBenchmark: () => void;
    onUpdated: (cb: (snapshot: DiagnosticsSnapshot) => void) => () => void;
  };
  overlay: {
    toggle: () => void;
    setVisible: (visible: boolean) => void;
    setClickThrough: (enabled: boolean) => void;
    setContentProtection: (enabled: boolean) => void;
    setFocusable: (focusable: boolean) => void;
    setHideFromDock: (hidden: boolean) => void;
    setVisibleOnAllWorkspaces: (enabled: boolean) => void;
    dragStart: () => void;
    dragMove: () => void;
    dragEnd: () => void;
    dragBy: (dx: number, dy: number) => void;
    push: (payload: OverlaySyncPayload) => void;
    requestSync: () => void;
    triggerAnswer: () => void;
    onSync: (cb: (payload: OverlaySyncPayload) => void) => () => void;
  };
  hotkeys: {
    onAnswer: (cb: () => void) => () => void;
  };
  documents: {
    pickAndExtract: () => Promise<CvPickAndExtractResponse>;
    extractBuffer: (req: {
      fileName: string;
      data: Uint8Array;
      mimeType?: string;
    }) => Promise<DocumentExtractionResult>;
    preserveOriginal: (req: {
      stagingId?: string;
      fileName: string;
      format: CvDocumentFormat;
      data?: Uint8Array;
    }) => Promise<{
      ok: boolean;
      storedFileId?: string;
      sha256?: string;
      byteSize?: number;
      error?: string;
    }>;
    openOriginal: (req: {
      storedFileId?: string;
      fileName: string;
      format: CvDocumentFormat;
      fallbackExcerpt?: string;
      openExternally?: boolean;
    }) => Promise<{ ok: boolean; error?: string }>;
    readOriginalPreview: (req: {
      storedFileId?: string;
      fileName: string;
      format: CvDocumentFormat;
      fallbackExcerpt?: string;
    }) => Promise<{
      ok: boolean;
      format: CvDocumentFormat;
      fileName: string;
      binaryAvailable: boolean;
      pdfBytes?: Uint8Array;
      textContent?: string;
      byteSize?: number;
      error?: string;
    }>;
    deleteOriginal: (storedFileId: string) => Promise<{ ok: boolean }>;
    resumeStagedImport: (stagingId: string) => Promise<DocumentExtractionResult>;
  };
  career: {
    get: () => Promise<CareerProfileUnion>;
    save: (profile: CareerProfileUnion) => Promise<CareerProfileUnion>;
    reset: () => Promise<CareerProfileUnion>;
    onChanged: (cb: (profile: CareerProfileUnion) => void) => () => void;
    getRecovery: () => Promise<CareerRecoveryState>;
    saveUnsavedDraft: (draft: UnsavedCvDraftState) => Promise<CareerRecoveryState>;
    clearUnsavedDraft: (draftId?: string) => Promise<CareerRecoveryState>;
    savePendingImport: (pending: PendingCvImportState) => Promise<CareerRecoveryState>;
    clearPendingImport: () => Promise<CareerRecoveryState>;
    runWorkflow: (req: CareerWorkflowApiRequest) => Promise<CareerWorkflowApiResult>;
    cancelWorkflow: (requestId: string) => void;
    exportFile: (req: {
      suggestedName: string;
      content: string;
      format: "md" | "html" | "txt" | "json" | "pdf";
    }) => Promise<{ cancelled: boolean; fileName?: string; error?: string }>;
    printCv: (html: string) => Promise<{ ok: boolean; error?: string }>;
    exportArchive: () => Promise<{
      cancelled: boolean;
      fileName?: string;
      bundledOriginalsCount?: number;
      missingOriginals?: string[];
      error?: string;
    }>;
    inspectBackupFile: () => Promise<{
      cancelled: boolean;
      inspectionId?: string;
      inspection?: CareerBackupInspection;
    }>;
    inspectBackupBuffer: (req: {
      fileName: string;
      data: Uint8Array;
    }) => Promise<{
      inspectionId?: string;
      inspection: CareerBackupInspection;
    }>;
    confirmRestore: (inspectionId: string) => Promise<CareerProfileUnion>;
    migrateLegacySettings: () => Promise<{
      career: CareerProfileUnion;
      report: LegacyCareerMigrationReport;
    }>;
  };
  interview: {
    saveConfig: (config: Partial<InterviewConfig>) => Promise<CareerProfileUnion>;
    deleteConfig: (configId: string) => Promise<CareerProfileUnion>;
    deleteSession: (sessionId: string) => Promise<CareerProfileUnion>;
    start: (req: {
      requestId: string;
      configId?: string;
      inlineConfig?: Partial<InterviewConfig>;
      conversationId: string;
      sessionGeneration: number;
      userConfirmedExternalSend?: boolean;
    }) => Promise<{
      ok: boolean;
      session?: InterviewSession;
      career?: CareerProfileUnion;
      errorCode?: string;
      message?: string;
    }>;
    submitAnswer: (req: {
      requestId: string;
      sessionId: string;
      answerText: string;
      submissionKey: string;
      inputSource: "manual" | "voice";
      sessionGeneration: number;
      userConfirmedExternalSend?: boolean;
    }) => Promise<{
      ok: boolean;
      session?: InterviewSession;
      career?: CareerProfileUnion;
      errorCode?: string;
      message?: string;
    }>;
    pause: (req: { sessionId: string; sessionGeneration: number }) => Promise<{
      ok: boolean;
      session?: InterviewSession;
      career?: CareerProfileUnion;
      errorCode?: string;
      message?: string;
    }>;
    resume: (req: { sessionId: string; sessionGeneration: number }) => Promise<{
      ok: boolean;
      session?: InterviewSession;
      career?: CareerProfileUnion;
      errorCode?: string;
      message?: string;
    }>;
    end: (req: { requestId: string; sessionId: string; sessionGeneration: number }) => Promise<{
      ok: boolean;
      session?: InterviewSession;
      career?: CareerProfileUnion;
      errorCode?: string;
      message?: string;
    }>;
    cancel: (requestId: string) => void;
  };
  liveInterview: {
    upsertSession: (record: LiveInterviewSessionRecord) => Promise<CareerProfileUnion>;
    deleteSession: (sessionId: string) => Promise<CareerProfileUnion>;
  };
  conversation: {
    get: () => Promise<PersistedConversationSnapshot | null>;
    save: (snapshot: PersistedConversationSnapshot) => Promise<PersistedConversationSnapshot>;
    clear: () => Promise<void>;
    list: () => Promise<{ activeThreadId: string | null; threads: ConversationThreadSummary[] }>;
    getThread: (threadId: string) => Promise<ConversationThread | null>;
    saveThread: (
      thread: ConversationThread,
      opts?: { setActive?: boolean },
    ) => Promise<ConversationThread>;
    renameThread: (threadId: string, title: string) => Promise<ConversationThread | null>;
    pinThread: (threadId: string, pinned: boolean) => Promise<ConversationThread | null>;
    deleteThread: (
      threadId: string,
    ) => Promise<{ activeThreadId: string | null; threads: ConversationThreadSummary[] }>;
    setActive: (threadId: string | null) => Promise<{ activeThreadId: string | null }>;
  };
  app: {
    getPlatform: () => Promise<PlatformInfo>;
    getPrivacyStatus: () => Promise<PrivacyRuntimeStatus>;
    onPrivacyStatusChanged: (cb: (status: PrivacyRuntimeStatus) => void) => () => void;
    showControl: () => void;
    hideControl: () => void;
    setMainContentProtection: (enabled: boolean) => void;
    panicToggle: () => void;
    quit: () => void;
    dismissBackupNotice: () => Promise<RendererSettings>;
    eraseAllData: () => Promise<RendererSettings>;
    openExternal: (url: string) => void;
    copyText: (text: string) => void;
    onWindowEvent: (cb: (event: AppWindowEvent) => void) => () => void;
  };
}
