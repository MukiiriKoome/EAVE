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
  RollingSummaryRequest,
  RollingSummaryResult,
} from "./types";
import type { CareerProfileUnion } from "./career";
import type { CareerWorkflowId, ParsedWorkflowOutput } from "./careerWorkflows";
import type {
  CvDocumentFormat,
  CvPickAndExtractResponse,
  DocumentExtractionResult,
} from "./cvImport";
import type { AppWindowEvent, OverlaySyncPayload } from "./ipc";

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

/** The typed surface exposed to the renderer as `window.keet` (via preload). */
export interface KeetApi {
  settings: {
    get: () => Promise<RendererSettings>;
    set: (partial: SettingsPatch) => Promise<RendererSettings>;
    setApiKey: (provider: ApiKeyProvider, value: string) => Promise<RendererSettings>;
    reset: () => Promise<RendererSettings>;
    onChanged: (cb: (s: RendererSettings) => void) => () => void;
  };
  stt: {
    transcribe: (req: SttTranscribeRequest) => Promise<SttTranscribeResult>;
    cancel: (requestId?: string) => void;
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
    deleteOriginal: (storedFileId: string) => Promise<{ ok: boolean }>;
  };
  career: {
    get: () => Promise<CareerProfileUnion>;
    save: (profile: CareerProfileUnion) => Promise<CareerProfileUnion>;
    reset: () => Promise<CareerProfileUnion>;
    onChanged: (cb: (profile: CareerProfileUnion) => void) => () => void;
    runWorkflow: (req: CareerWorkflowApiRequest) => Promise<CareerWorkflowApiResult>;
    cancelWorkflow: (requestId: string) => void;
    exportFile: (req: {
      suggestedName: string;
      content: string;
      format: "md" | "html" | "txt" | "json" | "pdf";
    }) => Promise<{ cancelled: boolean; fileName?: string; error?: string }>;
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
    openExternal: (url: string) => void;
    copyText: (text: string) => void;
    onWindowEvent: (cb: (event: AppWindowEvent) => void) => () => void;
  };
}
