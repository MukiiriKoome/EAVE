import { clipboard, contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import { IPC, type AppWindowEvent, type OverlaySyncPayload } from "@shared/ipc";
import type {
  RendererSettings,
  SettingsPatch,
  ApiKeyProvider,
  LlmRequest,
  LlmStreamToken,
  LlmStreamEnd,
  SttTranscribeRequest,
} from "@shared/types";
import type { EaveApi } from "@shared/api";

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: EaveApi = {
  settings: {
    get: () => ipcRenderer.invoke(IPC.settingsGet),
    set: (partial: SettingsPatch) => ipcRenderer.invoke(IPC.settingsSet, partial),
    setApiKey: (provider: ApiKeyProvider, value: string) =>
      ipcRenderer.invoke(IPC.settingsSetApiKey, provider, value),
    reset: () => ipcRenderer.invoke(IPC.settingsReset),
    onChanged: (cb) => subscribe<RendererSettings>(IPC.settingsChanged, cb),
  },
  stt: {
    transcribe: (req: SttTranscribeRequest) => ipcRenderer.invoke(IPC.sttTranscribe, req),
  },
  llm: {
    start: (req: LlmRequest) => ipcRenderer.send(IPC.llmStart, req),
    cancel: (requestId: string) => ipcRenderer.send(IPC.llmCancel, requestId),
    test: () => ipcRenderer.invoke(IPC.llmTest),
    listModels: (provider: string) => ipcRenderer.invoke(IPC.llmListModels, provider),
    onToken: (cb) => subscribe<LlmStreamToken>(IPC.llmToken, cb),
    onEnd: (cb) => subscribe<LlmStreamEnd>(IPC.llmEnd, cb),
  },
  overlay: {
    toggle: () => ipcRenderer.send(IPC.overlayToggle),
    setVisible: (visible: boolean) => ipcRenderer.send(IPC.overlaySetVisible, visible),
    setClickThrough: (enabled: boolean) => ipcRenderer.send(IPC.overlaySetClickThrough, enabled),
    setContentProtection: (enabled: boolean) =>
      ipcRenderer.send(IPC.overlaySetContentProtection, enabled),
    setFocusable: (focusable: boolean) => ipcRenderer.send(IPC.overlaySetFocusable, focusable),
    setHideFromDock: (hidden: boolean) => ipcRenderer.send(IPC.overlaySetHideFromDock, hidden),
    dragStart: () => ipcRenderer.send(IPC.overlayDragStart),
    dragMove: () => ipcRenderer.send(IPC.overlayDragMove),
    dragEnd: () => ipcRenderer.send(IPC.overlayDragEnd),
    push: (payload: OverlaySyncPayload) => ipcRenderer.send(IPC.overlayPush, payload),
    requestSync: () => ipcRenderer.send(IPC.overlayRequestSync),
    triggerAnswer: () => ipcRenderer.send(IPC.overlayTriggerAnswer),
    onSync: (cb) => subscribe<OverlaySyncPayload>(IPC.overlaySync, cb),
  },
  hotkeys: {
    onAnswer: (cb) => subscribe<void>(IPC.hotkeyAnswer, () => cb()),
  },
  app: {
    getPlatform: () => ipcRenderer.invoke(IPC.appGetPlatform),
    showControl: () => ipcRenderer.send(IPC.appShowControl),
    hideControl: () => ipcRenderer.send(IPC.appHideControl),
    setMainContentProtection: (enabled: boolean) =>
      ipcRenderer.send(IPC.appSetMainContentProtection, enabled),
    panicToggle: () => ipcRenderer.send(IPC.panicToggle),
    quit: () => ipcRenderer.send(IPC.appQuit),
    openExternal: (url: string) => ipcRenderer.send(IPC.openExternal, url),
    copyText: (text: string) => clipboard.writeText(text),
    onWindowEvent: (cb) => subscribe<AppWindowEvent>(IPC.appWindowEvent, cb),
  },
};

contextBridge.exposeInMainWorld("eave", api);
