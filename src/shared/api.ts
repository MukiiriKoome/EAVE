import type {
  RendererSettings,
  SettingsPatch,
  ApiKeyProvider,
  LlmRequest,
  LlmStreamToken,
  LlmStreamEnd,
  SttTranscribeRequest,
  SttTranscribeResult,
  TestConnectionResult,
  PlatformInfo,
} from "./types";
import type { AppWindowEvent, OverlaySyncPayload } from "./ipc";

/** The typed surface exposed to the renderer as `window.eave` (via preload). */
export interface EaveApi {
  settings: {
    get: () => Promise<RendererSettings>;
    set: (partial: SettingsPatch) => Promise<RendererSettings>;
    setApiKey: (provider: ApiKeyProvider, value: string) => Promise<RendererSettings>;
    reset: () => Promise<RendererSettings>;
    onChanged: (cb: (s: RendererSettings) => void) => () => void;
  };
  stt: {
    transcribe: (req: SttTranscribeRequest) => Promise<SttTranscribeResult>;
  };
  llm: {
    start: (req: LlmRequest) => void;
    cancel: (requestId: string) => void;
    test: () => Promise<TestConnectionResult>;
    listModels: (provider: string) => Promise<{ models: string[]; live: boolean; error?: string }>;
    onToken: (cb: (t: LlmStreamToken) => void) => () => void;
    onEnd: (cb: (e: LlmStreamEnd) => void) => () => void;
  };
  overlay: {
    toggle: () => void;
    setVisible: (visible: boolean) => void;
    setClickThrough: (enabled: boolean) => void;
    setContentProtection: (enabled: boolean) => void;
    setFocusable: (focusable: boolean) => void;
    setHideFromDock: (hidden: boolean) => void;
    dragStart: () => void;
    dragMove: () => void;
    dragEnd: () => void;
    push: (payload: OverlaySyncPayload) => void;
    requestSync: () => void;
    triggerAnswer: () => void;
    onSync: (cb: (payload: OverlaySyncPayload) => void) => () => void;
  };
  hotkeys: {
    onAnswer: (cb: () => void) => () => void;
  };
  app: {
    getPlatform: () => Promise<PlatformInfo>;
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
