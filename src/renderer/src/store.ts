import { create } from "zustand";
import type { InputSource, RendererSettings, Speaker, TranscriptEntry } from "@shared/types";

export type CheckStatus = "not-configured" | "checking" | "ready" | "needs-attention";

export interface SourceCheckState {
  status: CheckStatus;
  message: string;
  level: number;
  signalDetected: boolean;
  sourceLabel: string;
}

export interface AnswerEntry {
  id: string;
  question: string;
  text: string;
  providerLabel: string;
  durationMs: number | null;
  createdAt: number;
  shorter?: boolean;
  focusRole?: "user" | "other";
  focusSource?: InputSource;
}

export interface AnswerStartMeta {
  question?: string;
  providerLabel?: string;
  shorter?: boolean;
  regenerate?: boolean;
  focusRole?: "user" | "other";
  focusSource?: InputSource;
}

const INITIAL_MIC_CHECK: SourceCheckState = {
  status: "not-configured",
  message: "Not tested",
  level: 0,
  signalDetected: false,
  sourceLabel: "",
};

const INITIAL_SYSTEM_CHECK: SourceCheckState = {
  status: "not-configured",
  message: "Not tested",
  level: 0,
  signalDetected: false,
  sourceLabel: "",
};

interface KeetState {
  settings: RendererSettings | null;
  listening: boolean;
  transcribing: boolean;
  status: string;
  error: string | null;
  micLevel: number;
  systemLevel: number;
  micCheck: SourceCheckState;
  systemCheck: SourceCheckState;
  transcript: TranscriptEntry[];
  /** Latest (active or most recent completed) answer text. */
  answer: string;
  answering: boolean;
  activeQuestion: string;
  activeProviderLabel: string;
  activeShorter: boolean;
  activeFocusRole: "user" | "other";
  activeFocusSource: InputSource;
  answerStartedAt: number | null;
  answerDurationMs: number | null;
  /** Earlier completed answers from this session, newest first. */
  previousAnswers: AnswerEntry[];

  setSettings: (s: RendererSettings) => void;
  setListening: (v: boolean) => void;
  setTranscribing: (v: boolean) => void;
  setStatus: (s: string) => void;
  setError: (e: string | null) => void;
  setAudioLevel: (speaker: Speaker, level: number) => void;
  setMicCheck: (patch: Partial<SourceCheckState>) => void;
  setSystemCheck: (patch: Partial<SourceCheckState>) => void;
  addTranscript: (e: TranscriptEntry) => void;
  clearConversation: () => void;
  startAnswer: (meta?: AnswerStartMeta) => void;
  appendAnswer: (delta: string) => void;
  endAnswer: () => void;
  setAnswer: (text: string) => void;
}

export const useStore = create<KeetState>()((set) => ({
  settings: null,
  listening: false,
  transcribing: false,
  status: "Ready when you are.",
  error: null,
  micLevel: 0,
  systemLevel: 0,
  micCheck: INITIAL_MIC_CHECK,
  systemCheck: INITIAL_SYSTEM_CHECK,
  transcript: [],
  answer: "",
  answering: false,
  activeQuestion: "",
  activeProviderLabel: "",
  activeShorter: false,
  activeFocusRole: "other",
  activeFocusSource: "live",
  answerStartedAt: null,
  answerDurationMs: null,
  previousAnswers: [],

  setSettings: (s) => set({ settings: s }),
  setListening: (v) => set({ listening: v }),
  setTranscribing: (v) => set({ transcribing: v }),
  setStatus: (s) => set({ status: s }),
  setError: (e) => set({ error: e }),
  setAudioLevel: (speaker, level) =>
    set(speaker === "you" ? { micLevel: level } : { systemLevel: level }),
  setMicCheck: (patch) => set((st) => ({ micCheck: { ...st.micCheck, ...patch } })),
  setSystemCheck: (patch) => set((st) => ({ systemCheck: { ...st.systemCheck, ...patch } })),
  addTranscript: (e) => set((st) => ({ transcript: [...st.transcript, e].slice(-200) })),
  clearConversation: () =>
    set({
      transcript: [],
      answer: "",
      answering: false,
      activeQuestion: "",
      activeProviderLabel: "",
      activeShorter: false,
      activeFocusRole: "other",
      activeFocusSource: "live",
      answerStartedAt: null,
      answerDurationMs: null,
      previousAnswers: [],
      transcribing: false,
      error: null,
    }),
  startAnswer: (meta) =>
    set((st) => {
      const nextQuestion = meta?.question ?? st.activeQuestion;
      // Do not archive the current draft as an ordinary completed turn when
      // regenerating or shortening the currently active question.
      const isReplacingCurrent =
        (Boolean(meta?.regenerate) && (!meta?.question || meta?.question === st.activeQuestion)) ||
        (Boolean(meta?.shorter) && Boolean(meta?.question) && meta?.question === st.activeQuestion);

      const archived: AnswerEntry[] =
        st.answer.trim() && !isReplacingCurrent
          ? [
              {
                id: crypto.randomUUID(),
                question: st.activeQuestion,
                text: st.answer,
                providerLabel: st.activeProviderLabel,
                durationMs: st.answerDurationMs,
                createdAt: st.answerStartedAt ?? Date.now(),
                shorter: st.activeShorter || undefined,
                focusRole: st.activeFocusRole,
                focusSource: st.activeFocusSource,
              },
              ...st.previousAnswers,
            ].slice(0, 20)
          : st.previousAnswers;

      const nextFocusRole = meta?.focusRole ?? st.activeFocusRole;
      const nextFocusSource =
        meta?.focusSource ?? (nextFocusRole === "user" ? "manual" : "live");

      return {
        previousAnswers: archived,
        answer: "",
        answering: true,
        activeQuestion: nextQuestion,
        activeProviderLabel: meta?.providerLabel ?? st.activeProviderLabel,
        activeShorter: Boolean(meta?.shorter),
        activeFocusRole: nextFocusRole,
        activeFocusSource: nextFocusSource,
        answerStartedAt: Date.now(),
        answerDurationMs: null,
        error: null,
      };
    }),
  appendAnswer: (delta) => set((st) => ({ answer: st.answer + delta })),
  endAnswer: () =>
    set((st) => ({
      answering: false,
      answerDurationMs:
        st.answerStartedAt && st.answer.length > 0
          ? Math.max(100, Date.now() - st.answerStartedAt)
          : null,
    })),
  setAnswer: (text) => set({ answer: text }),
}));
