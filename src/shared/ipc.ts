import type { SessionLifecycleState } from "./types";

/** Centralized IPC channel names so main/preload/renderer never drift. */
export const IPC = {
  // settings
  settingsGet: "settings:get",
  settingsSet: "settings:set",
  settingsSetApiKey: "settings:set-api-key",
  settingsReset: "settings:reset",
  settingsChanged: "settings:changed",

  // llm streaming, test & diagnostics
  llmStart: "llm:start",
  llmCancel: "llm:cancel",
  llmInvalidateSession: "llm:invalidate-session",
  llmSummarize: "llm:summarize",
  llmToken: "llm:token",
  llmEnd: "llm:end",
  llmTest: "llm:test",
  llmListModels: "llm:list-models",
  diagnosticsGet: "diagnostics:get",
  diagnosticsClear: "diagnostics:clear",
  diagnosticsRunBenchmark: "diagnostics:run-benchmark",
  diagnosticsCancelBenchmark: "diagnostics:cancel-benchmark",
  diagnosticsUpdated: "diagnostics:updated",

  // stt (cloud & local Whisper lifecycle)
  sttTranscribe: "stt:transcribe",
  sttCancel: "stt:cancel",
  whisperGetStatus: "whisper:get-status",
  whisperInstall: "whisper:install",
  whisperCancelInstall: "whisper:cancel-install",
  whisperVerify: "whisper:verify",
  whisperDeleteModel: "whisper:delete-model",
  whisperWarmup: "whisper:warmup",
  whisperTranscribe: "whisper:transcribe",
  whisperCancelTranscribe: "whisper:cancel-transcribe",
  whisperProgress: "whisper:progress",

  // tts (local neural Kokoro, system, & optional cloud speech synthesis)
  ttsGetStatus: "tts:get-status",
  ttsSpeakChunk: "tts:speak-chunk",
  ttsStopSystem: "tts:stop-system",
  ttsSynthesizeCloud: "tts:synthesize-cloud",
  ttsCancelCloud: "tts:cancel-cloud",
  ttsKokoroGetStatus: "tts:kokoro-get-status",
  ttsKokoroInstall: "tts:kokoro-install",
  ttsKokoroCancelInstall: "tts:kokoro-cancel-install",
  ttsKokoroVerify: "tts:kokoro-verify",
  ttsKokoroDeleteModel: "tts:kokoro-delete-model",
  ttsKokoroProgress: "tts:kokoro-progress",
  ttsSynthesizeKokoro: "tts:synthesize-kokoro",
  ttsCancelKokoro: "tts:cancel-kokoro",

  // overlay / window control
  overlayToggle: "overlay:toggle",
  overlaySetClickThrough: "overlay:set-click-through",
  overlaySetContentProtection: "overlay:set-content-protection",
  overlaySetFocusable: "overlay:set-focusable",
  overlaySetHideFromDock: "overlay:set-hide-from-dock",
  overlaySetVisibleOnAllWorkspaces: "overlay:set-visible-on-all-workspaces",
  overlaySetVisible: "overlay:set-visible",
  overlayDragStart: "overlay:drag-start",
  overlayDragMove: "overlay:drag-move",
  overlayDragEnd: "overlay:drag-end",
  overlayDragBy: "overlay:drag-by",
  panicToggle: "app:panic-toggle",

  // control renderer pushes UI state -> main relays to the overlay renderer
  overlayPush: "overlay:push",
  overlaySync: "overlay:sync",
  overlayRequestSync: "overlay:request-sync",
  overlayTriggerAnswer: "overlay:trigger-answer",

  // global hotkeys (main -> control renderer)
  hotkeyAnswer: "hotkey:answer",

  // document / CV extraction & immutable originals (control window only)
  cvPickAndExtract: "cv:pick-and-extract",
  cvExtractBuffer: "cv:extract-buffer",
  documentsPreserveOriginal: "documents:preserve-original",
  documentsOpenOriginal: "documents:open-original",
  documentsReadOriginalPreview: "documents:read-original-preview",
  documentsDeleteOriginal: "documents:delete-original",
  documentsResumeStagedImport: "documents:resume-staged-import",

  // career intelligence (control window only — never overlay)
  careerGet: "career:get",
  careerSave: "career:save",
  careerReset: "career:reset",
  careerChanged: "career:changed",
  careerGetRecovery: "career:get-recovery",
  careerSaveUnsavedDraft: "career:save-unsaved-draft",
  careerClearUnsavedDraft: "career:clear-unsaved-draft",
  careerSavePendingImport: "career:save-pending-import",
  careerClearPendingImport: "career:clear-pending-import",
  careerRunWorkflow: "career:run-workflow",
  careerCancelWorkflow: "career:cancel-workflow",
  careerExportFile: "career:export-file",
  careerPrintCv: "career:print-cv",
  careerExportArchive: "career:export-archive",
  careerInspectBackup: "career:inspect-backup",
  careerInspectBackupBuffer: "career:inspect-backup-buffer",
  careerConfirmRestore: "career:confirm-restore",
  careerMigrateLegacy: "career:migrate-legacy",
  settingsClearLegacyCareer: "settings:clear-legacy-career",

  // structured interview simulation & live interview persistence (control window only — never overlay)
  interviewSaveConfig: "interview:save-config",
  interviewDeleteConfig: "interview:delete-config",
  interviewDeleteSession: "interview:delete-session",
  interviewStart: "interview:start",
  interviewSubmitAnswer: "interview:submit-answer",
  interviewPause: "interview:pause",
  interviewResume: "interview:resume",
  interviewEnd: "interview:end",
  interviewCancel: "interview:cancel",
  liveInterviewUpsertSession: "live-interview:upsert-session",
  liveInterviewDeleteSession: "live-interview:delete-session",

  // local general conversation history (multi-thread v2 + v1 compat)
  conversationGet: "conversation:get",
  conversationSave: "conversation:save",
  conversationClear: "conversation:clear",
  conversationList: "conversation:list",
  conversationGetThread: "conversation:get-thread",
  conversationSaveThread: "conversation:save-thread",
  conversationRenameThread: "conversation:rename-thread",
  conversationPinThread: "conversation:pin-thread",
  conversationDeleteThread: "conversation:delete-thread",
  conversationSetActive: "conversation:set-active",

  // app
  appGetPlatform: "app:get-platform",
  appGetPrivacyStatus: "app:get-privacy-status",
  appPrivacyStatusChanged: "app:privacy-status-changed",
  appShowControl: "app:show-control",
  appHideControl: "app:hide-control",
  appSetMainContentProtection: "app:set-main-content-protection",
  appWindowEvent: "app:window-event",
  appDismissBackupNotice: "app:dismiss-backup-notice",
  appEraseAllData: "app:erase-all-data",
  appQuit: "app:quit",
  openExternal: "app:open-external",
} as const;

export type AppWindowEvent = "overlay-shown" | "overlay-hidden" | "control-restored";

/** Payload mirrored from the control window to the stealth overlay. */
export interface OverlayPreviousAnswer {
  id: string;
  question: string;
  answer: string;
  createdAt: number;
}

export interface OverlaySyncPayload {
  listening: boolean;
  transcribing: boolean;
  status: string;
  error: string | null;
  lastQuestion: string;
  answer: string;
  answering: boolean;
  provider: string;
  persona: string;
  previousAnswers?: OverlayPreviousAnswer[];
  sessionId?: string | null;
  sessionGeneration?: number;
  sessionState?: SessionLifecycleState;
}

export type IpcChannel = (typeof IPC)[keyof typeof IPC];
