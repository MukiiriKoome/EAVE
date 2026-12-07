import {
  ArrowRight,
  AudioLines,
  Cpu,
  ICON_STROKE,
  Mic,
  PictureInPicture2,
  ShieldCheck,
  UserRound,
  Zap,
} from "./icons";
import { EaveBrandTile } from "./EaveBrand";
import { Card, Notice } from "./ui";

const FLOW_STEPS = [
  {
    id: "audio",
    title: "Audio input",
    subtitle: "Control renderer",
    detail:
      "Captures your microphone and call audio with automatic speech detection while listening is active.",
    icon: Mic,
  },
  {
    id: "stt",
    title: "Speech recognition",
    subtitle: "Local worker / Cloud",
    detail:
      "Each finalised speech chunk is transcribed in a sandboxed Local Whisper WebWorker or Groq / OpenAI STT.",
    icon: AudioLines,
  },
  {
    id: "context",
    title: "Context & prompt",
    subtitle: "Pipeline + Main",
    detail:
      "Combines recent conversation turns, approved Career Memory (from CV Studio), temporary session focus, communication style, and active conversation mode instructions.",
    icon: UserRound,
  },
  {
    id: "ai",
    title: "AI provider",
    subtitle: "Main process",
    detail:
      "Streams the request directly from Electron's main process using stored keys — secrets never reach the overlay.",
    icon: Cpu,
  },
  {
    id: "stream",
    title: "Streamed response",
    subtitle: "IPC + Store",
    detail:
      "Tokens stream back to the control window store and mirror over IPC to the floating overlay.",
    icon: Zap,
  },
  {
    id: "overlay",
    title: "Floating overlay",
    subtitle: "Lightweight viewer",
    detail:
      "Separate transparent always-on-top window that renders mirrored answers and triggers manual prompts.",
    icon: PictureInPicture2,
  },
];

export function HowEaveWorks(): JSX.Element {
  return (
    <div className="space-y-6">
      <header className="flex items-start gap-3">
        <EaveBrandTile size="md" />
        <div className="min-w-0">
          <h1 className="font-title2 font-semibold tracking-[-0.015em] text-ink-primary">
            How Eave works
          </h1>
          <p className="mt-1 font-caption1 leading-relaxed text-ink-secondary">
            A transparent look at Eave&apos;s two-window architecture, live pipeline, and why hiding the
            floating overlay does not interrupt listening or AI generation.
          </p>
        </div>
      </header>

      {/* Compact visual pipeline flow */}
      <Card variant="surface" className="p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-caption1 font-semibold text-ink-primary">Live data flow</h2>
          <span className="font-caption2 text-ink-muted">Main control window drives the pipeline</span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {FLOW_STEPS.map((step, idx) => {
            const Icon = step.icon;
            return (
              <div
                key={step.id}
                className="relative flex flex-col rounded-lg border border-line-subtle bg-bg-subtle p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-caption1 font-medium text-ink-primary">
                    <span className="grid h-6 w-6 place-items-center rounded-md bg-accent-tint text-accent-text">
                      <Icon size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
                    </span>
                    {idx + 1}. {step.title}
                  </span>
                  {idx < FLOW_STEPS.length - 1 && (
                    <ArrowRight
                      size={12}
                      strokeWidth={ICON_STROKE}
                      className="hidden text-ink-muted sm:inline"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <div className="mt-1 font-caption2 font-medium uppercase tracking-wider text-accent-text">
                  {step.subtitle}
                </div>
                <p className="mt-1.5 font-caption2 leading-relaxed text-ink-secondary">
                  {step.detail}
                </p>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Architecture ownership breakdown */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Card variant="surface" className="p-4">
          <h3 className="font-caption1 font-semibold text-ink-primary">
            Control window vs Floating overlay
          </h3>
          <ul className="mt-2 space-y-2 font-caption1 leading-relaxed text-ink-secondary">
            <li>
              <strong className="font-medium text-ink-primary">Main control window</strong> owns the
              audio streams, Local Whisper worker, Zustand session state, settings UI, and LLM
              requests (with <code className="font-caption2">backgroundThrottling: false</code>).
            </li>
            <li>
              <strong className="font-medium text-ink-primary">Floating overlay</strong> is a
              dedicated frameless transparent BrowserWindow that receives read-only mirrored state
              (<code className="font-caption2">overlay:sync</code>) via the main process.
            </li>
            <li>
              Because audio and streaming live in the control renderer and main process, closing or
              hiding the overlay only hides a display surface.
            </li>
          </ul>
        </Card>

        <Card variant="surface" className="p-4">
          <h3 className="font-caption1 font-semibold text-ink-primary">
            Hiding, stopping &amp; screen-capture limits
          </h3>
          <ul className="mt-2 space-y-2 font-caption1 leading-relaxed text-ink-secondary">
            <li>
              <strong className="font-medium text-ink-primary">Hiding / Panic Hide</strong> only
              conceals window surfaces (`win.hide()`) — live audio capture, transcription, and active
              AI streams keep running silently.
            </li>
            <li>
              <strong className="font-medium text-ink-primary">Stopping listening / cancelling AI</strong>{" "}
              is explicit: clicking Stop closes audio tracks; starting a new answer aborts prior
              streams via main-process `AbortController`.
            </li>
            <li>
              <strong className="font-medium text-ink-primary">Capture exclusion</strong> requests OS
              display exclusion where supported (Windows 10 2004+/11), has legacy limits on macOS,
              and is unsupported across Linux Wayland full-desktop sharing.
            </li>
          </ul>
        </Card>
      </div>

      <Notice
        tone="info"
        compact
        title="Full engineering reference"
        message="For the complete IPC flow, window bounds clamping, and lifecycle state diagram, see docs/architecture/overlay-architecture.md in the repository."
      />

      <div className="flex items-center gap-2 font-caption2 text-ink-muted">
        <ShieldCheck size={13} strokeWidth={ICON_STROKE} className="text-accent-text" aria-hidden="true" />
        <span>
          API keys stay exclusively in the main process (`safeStorage` when available) and are never
          sent to the overlay or stored in diagnostics.
        </span>
      </div>
    </div>
  );
}
