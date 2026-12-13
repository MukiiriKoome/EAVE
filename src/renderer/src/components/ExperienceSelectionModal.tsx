import { useRef, useState } from "react";
import { EaveMark } from "./EaveBrand";
import { Check } from "./icons";
import { Button, Dialog, FOCUS_RING } from "./ui";

type ExperienceChoice = "conversation" | "live-interview";

interface Props {
  open: boolean;
  onClose: () => void;
  onSelect: (experience: ExperienceChoice) => void;
}

interface ExperienceSpec {
  id: ExperienceChoice;
  title: string;
  description: string;
  specs: Array<{ label: string; value: string }>;
}

const EXPERIENCE_OPTIONS: ExperienceSpec[] = [
  {
    id: "conversation",
    title: "Conversation",
    description:
      "Ask questions, prepare for interviews, and draft messages. Works without a microphone.",
    specs: [
      { label: "Microphone", value: "Not needed" },
      { label: "CV & job details", value: "Optional" },
      { label: "Best for", value: "Prep and quick questions" },
    ],
  },
  {
    id: "live-interview",
    title: "Live interview",
    description:
      "A dedicated room for live calls. Eave listens and suggests answers as questions are asked.",
    specs: [
      { label: "Audio & microphone", value: "Required for listening" },
      { label: "CV, role & JD", value: "Used in every answer" },
      { label: "Best for", value: "Live interviews & calls" },
    ],
  },
];

function ConversationGlyph(): JSX.Element {
  return (
    <svg width="44" height="28" viewBox="0 0 44 28" fill="currentColor" aria-hidden="true">
      <rect x="0" y="2" width="30" height="6" rx="3" />
      <rect x="14" y="13" width="30" height="6" rx="3" opacity="0.6" />
      <rect x="0" y="24" width="18" height="4" rx="2" opacity="0.35" />
    </svg>
  );
}

function LiveWaveGlyph(): JSX.Element {
  return (
    <svg width="44" height="28" viewBox="0 0 44 28" fill="currentColor" aria-hidden="true">
      <rect x="0" y="10" width="5" height="8" rx="2.5" opacity="0.5" />
      <rect x="9.5" y="5" width="5" height="18" rx="2.5" opacity="0.75" />
      <rect x="19" y="0" width="5" height="28" rx="2.5" />
      <rect x="28.5" y="6" width="5" height="16" rx="2.5" opacity="0.75" />
      <rect x="38" y="11" width="5" height="6" rx="2.5" opacity="0.5" />
    </svg>
  );
}

/**
 * Post-onboarding start choice modal presenting Eave's two primary workspaces side by side
 * with clear operational differences, keyboard arrow navigation, and direct launch actions.
 */
export function ExperienceSelectionModal({ open, onClose, onSelect }: Props): JSX.Element | null {
  const [selected, setSelected] = useState<ExperienceChoice>("conversation");
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  if (!open) return null;

  const handleFinish = (): void => {
    onSelect(selected);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      widthClass="max-w-[680px]"
      paddingClass="p-7 pb-6 sm:p-8 sm:pb-6"
      headerBadge={
        <div className="flex h-[34px] w-[34px] items-center justify-center rounded-[10px] bg-accent-tint text-accent-text">
          <EaveMark size={20} />
        </div>
      }
      title="Welcome to Eave"
      titleClassName="text-[22px] leading-[1.25] font-medium tracking-[-0.015em] text-ink-primary"
      description="Private, real-time help for interviews, meetings, and calls. Where would you like to start?"
      descriptionClassName="mt-1.5 max-w-[52ch] text-[14px] leading-[1.55] text-ink-secondary"
      footerClassName="mt-6 flex flex-wrap items-center gap-2.5"
      footer={
        <>
          <span className="min-w-[200px] flex-1 font-caption1 text-ink-muted">
            You can switch anytime from the header.
          </span>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Skip
          </Button>
          <Button variant="primary" size="md" onClick={handleFinish}>
            {selected === "conversation" ? "Open Conversation" : "Open Live Interview"}
          </Button>
        </>
      }
    >
      <div
        className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2"
        role="radiogroup"
        aria-label="Where to start"
      >
        {EXPERIENCE_OPTIONS.map((option, idx) => {
          const checked = selected === option.id;
          return (
            <button
              key={option.id}
              ref={(el) => {
                optionRefs.current[idx] = el;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              onClick={() => setSelected(option.id)}
              onKeyDown={(e) => {
                if (
                  e.key === "ArrowRight" ||
                  e.key === "ArrowDown" ||
                  e.key === "ArrowLeft" ||
                  e.key === "ArrowUp"
                ) {
                  e.preventDefault();
                  const delta = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
                  const nextIdx =
                    (idx + delta + EXPERIENCE_OPTIONS.length) % EXPERIENCE_OPTIONS.length;
                  setSelected(EXPERIENCE_OPTIONS[nextIdx].id);
                  optionRefs.current[nextIdx]?.focus();
                }
              }}
              className={`relative flex flex-col rounded-xl border p-5 pb-2.5 text-left transition-colors duration-150 ${FOCUS_RING} ${
                checked
                  ? "border-accent bg-accent-tint shadow-sm"
                  : "border-line bg-bg-surface hover:border-accent-border hover:bg-bg-elevated/60"
              }`}
            >
              <span
                aria-hidden="true"
                className={`absolute right-4 top-4 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-fg transition-all duration-150 ${
                  checked ? "scale-100 opacity-100" : "scale-75 opacity-0"
                }`}
              >
                <Check size={12} strokeWidth={2.2} />
              </span>

              <div
                className={`mb-4 h-7 transition-colors duration-150 ${
                  checked ? "text-accent-text" : "text-ink-muted"
                }`}
              >
                {option.id === "conversation" ? <ConversationGlyph /> : <LiveWaveGlyph />}
              </div>

              <h3 className="text-[16px] leading-snug font-medium text-ink-primary">
                {option.title}
              </h3>
              <p className="mt-1.5 mb-4 text-[13.5px] leading-[1.55] text-ink-secondary">
                {option.description}
              </p>

              <dl className="mt-auto w-full border-t border-line-subtle">
                {option.specs.map((spec) => (
                  <div
                    key={spec.label}
                    className="flex items-baseline justify-between gap-4 border-b border-line-subtle py-2 text-[12.5px] last:border-b-0"
                  >
                    <dt className="text-ink-muted">{spec.label}</dt>
                    <dd className="m-0 text-right text-ink-primary">{spec.value}</dd>
                  </div>
                ))}
              </dl>
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}
