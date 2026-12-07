import { useState } from "react";
import { EaveMark } from "./EaveBrand";
import { Briefcase, MessageSquare, Sparkles, Target, ICON_STROKE } from "./icons";
import { Button, Dialog } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  onSelect: (experience: "conversation" | "live-interview") => void;
}

/**
 * Modal shown after onboarding completion to let users choose their primary experience.
 * This separates the two distinct workflows:
 * - Conversation: Manual AI chat for questions, interview prep, meeting notes
 * - Live Interview: Meeting assistance with audio capture, auto-transcription, and auto-answers
 */
export function ExperienceSelectionModal({ open, onClose, onSelect }: Props): JSX.Element | null {
  const [selected, setSelected] = useState<"conversation" | "live-interview">("conversation");

  if (!open) return null;

  const handleFinish = () => {
    onSelect(selected);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={() => void handleFinish()}
      title="Choose your Eave experience"
      description="Both are available — pick the one you'll use most to get started."
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          <Button variant="secondary" size="sm" onClick={() => onClose()}>
            Not now
          </Button>
          <Button variant="primary" size="sm" onClick={() => void handleFinish()}>
            Continue
          </Button>
        </div>
      }
    >
      <div className="mb-4 flex items-center gap-3.5 rounded-lg border border-line-subtle bg-bg-subtle/60 px-3.5 py-2.5">
        <EaveMark size={48} className="shrink-0 text-accent-text" />
        <div className="min-w-0">
          <div className="font-body-strong font-semibold tracking-[-0.015em] text-ink-primary">
            Welcome to Eave
          </div>
          <p className="mt-0.5 font-caption1 leading-snug text-ink-secondary">
            Private, real-time copilot for live interviews, meetings, and calls.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3" role="radiogroup" aria-label="Choose experience">
        {/* Conversation Experience */}
        <button
          type="button"
          role="radio"
          aria-checked={selected === "conversation"}
          onClick={() => setSelected("conversation")}
          className={`relative flex flex-col items-start gap-2 rounded-xl border p-4 transition-all ${
            selected === "conversation"
              ? "border-accent bg-accent-tint shadow-sm"
              : "border-line bg-bg-surface hover:border-line-strong hover:bg-bg-elevated"
          }`}
        >
          <div className="flex w-full items-center gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                selected === "conversation" ? "bg-accent text-accent-text" : "bg-bg-subtle text-ink-muted"
              }`}
              aria-hidden="true"
            >
              <MessageSquare size={20} strokeWidth={ICON_STROKE} />
            </div>
            <div className="min-w-0">
              <h3 className="font-body-strong text-ink-primary">Conversation</h3>
              <p className="mt-0.5 font-caption1 text-ink-secondary">
                Manual AI chat — ask questions, prep for interviews, draft emails, take meeting notes
              </p>
            </div>
          </div>
          <div className="flex w-full items-center gap-2 text-ink-muted font-caption1">
            <Sparkles size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
            <span>No microphone needed</span>
            <span className="w-px h-4 bg-line-subtle" aria-hidden="true" />
            <Target size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
            <span>Focused, intentional questions</span>
            <span className="w-px h-4 bg-line-subtle" aria-hidden="true" />
            <Briefcase size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
            <span>Interview prep & career tools</span>
          </div>
        </button>

        {/* Live Interview Experience */}
        <button
          type="button"
          role="radio"
          aria-checked={selected === "live-interview"}
          onClick={() => setSelected("live-interview")}
          className={`relative flex flex-col items-start gap-2 rounded-xl border p-4 transition-all ${
            selected === "live-interview"
              ? "border-accent bg-accent-tint shadow-sm"
              : "border-line bg-bg-surface hover:border-line-strong hover:bg-bg-elevated"
          }`}
        >
          <div className="flex w-full items-center gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                selected === "live-interview" ? "bg-accent text-accent-text" : "bg-bg-subtle text-ink-muted"
              }`}
              aria-hidden="true"
            >
              <Target size={20} strokeWidth={ICON_STROKE} />
            </div>
            <div className="min-w-0">
              <h3 className="font-body-strong text-ink-primary">Live Interview</h3>
              <p className="mt-0.5 font-caption1 text-ink-secondary">
                Meeting assistance — auto-captures audio, transcribes live, generates answers in real-time
              </p>
            </div>
          </div>
          <div className="flex w-full items-center gap-2 text-ink-muted font-caption1">
            <Sparkles size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
            <span>Microphone + system audio required</span>
            <span className="w-px h-4 bg-line-subtle" aria-hidden="true" />
            <Target size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
            <span>Auto-answers for interviewer questions</span>
            <span className="w-px h-4 bg-line-subtle" aria-hidden="true" />
            <Briefcase size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
            <span>CV, role & JD context built-in</span>
          </div>
        </button>
      </div>

      <p className="mt-4 text-center font-caption1 text-ink-muted">
        You can switch between experiences anytime from the header. Both share your AI provider settings.
      </p>
    </Dialog>
  );
}