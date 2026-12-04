import { create } from "zustand";
import type { RendererSettings, Speaker, TranscriptEntry } from "@shared/types";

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
}

export interface AnswerStartMeta {
  question?: string;
  providerLabel?: string;
  shorter?: boolean;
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

interface EaveState {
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
  upsertTranscript: (e: TranscriptEntry) => void;
  removeTranscript: (id: string) => void;
  clearConversation: () => void;
  startAnswer: (meta?: AnswerStartMeta) => void;
  appendAnswer: (delta: string) => void;
  endAnswer: () => void;
  setAnswer: (text: string) => void;
}

export const useStore = create<EaveState>()((set) => ({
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
  upsertTranscript: (e) =>
    set((st) => {
      const idx = st.transcript.findIndex((item) => item.id === e.id);
      if (idx === -1) return { transcript: [...st.transcript, e].slice(-200) };
      const next = st.transcript.slice();
      next[idx] = e;
      return { transcript: next };
    }),
  removeTranscript: (id) =>
    set((st) => ({ transcript: st.transcript.filter((item) => item.id !== id) })),
  clearConversation: () =>
    set({
      transcript: [],
      answer: "",
      answering: false,
      activeQuestion: "",
      activeProviderLabel: "",
      activeShorter: false,
      answerStartedAt: null,
      answerDurationMs: null,
      previousAnswers: [],
      transcribing: false,
      error: null,
    }),
  startAnswer: (meta) =>
    set((st) => {
      const archived: AnswerEntry[] = st.answer.trim()
        ? [
            {
              id: crypto.randomUUID(),
              question: st.activeQuestion,
              text: st.answer,
              providerLabel: st.activeProviderLabel,
              durationMs: st.answerDurationMs,
              createdAt: st.answerStartedAt ?? Date.now(),
              shorter: st.activeShorter || undefined,
            },
            ...st.previousAnswers,
          ].slice(0, 20)
        : st.previousAnswers;

      return {
        previousAnswers: archived,
        answer: "",
        answering: true,
        activeQuestion: meta?.question ?? st.activeQuestion,
        activeProviderLabel: meta?.providerLabel ?? st.activeProviderLabel,
        activeShorter: Boolean(meta?.shorter),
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
