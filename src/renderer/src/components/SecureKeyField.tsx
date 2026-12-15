import { useEffect, useId, useState } from "react";
import { sanitizeErrorText, validateApiKey } from "@shared/feedback";
import type { ApiKeyProvider, RendererSettings } from "@shared/types";
import { feedback } from "../lib/feedbackService";
import { ExternalLink, Eye, EyeOff, ICON_STROKE } from "./icons";
import { Button, Dialog, FOCUS_RING, FieldMessage, Input } from "./ui";

export function SecureKeyField({
  provider,
  label,
  description,
  keyUrl,
  keyUrlLabel,
  status,
  keyStorageEncrypted,
  onSaved,
}: {
  provider: ApiKeyProvider;
  label: string;
  description: string;
  keyUrl?: string;
  keyUrlLabel?: string;
  status: { configured: boolean; hint: string };
  keyStorageEncrypted?: boolean;
  onSaved: (s: RendererSettings) => void;
}): JSX.Element {
  const errId = useId();
  const [draft, setDraft] = useState("");
  const [showDraft, setShowDraft] = useState(false);
  const [editing, setEditing] = useState(!status.configured);
  const [saving, setSaving] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);

  useEffect(() => {
    setEditing(!status.configured);
    setDraft("");
    setShowDraft(false);
    setFieldError(null);
  }, [provider, status.configured]);

  const save = async (): Promise<void> => {
    const validationError = validateApiKey(provider, draft);
    if (validationError) {
      setFieldError(validationError);
      return;
    }
    setFieldError(null);
    setSaving(true);
    try {
      const next = await window.keet.settings.setApiKey(provider, draft.trim());
      onSaved(next);
      setDraft("");
      setShowDraft(false);
      setEditing(false);
      feedback.resolveBannersByPrefix("ai:");
      feedback.success(`${label} API key saved`, `key:saved:${provider}`);
    } catch (err) {
      setFieldError(
        sanitizeErrorText(err) ||
          "Eave couldn't save this API key to storage. Check disk permissions and try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const disconnect = async (): Promise<void> => {
    setSaving(true);
    try {
      const next = await window.keet.settings.setApiKey(provider, "");
      onSaved(next);
      setDraft("");
      setShowDraft(false);
      setFieldError(null);
      setEditing(true);
      setConfirmDisconnectOpen(false);
      feedback.info(`${label} disconnected`, `key:removed:${provider}`);
    } catch (err) {
      setConfirmDisconnectOpen(false);
      feedback.error(
        sanitizeErrorText(err) || `Couldn't remove ${label} API key. Try again.`,
        "settings:save-failed",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-xl border border-line bg-bg-surface shadow-surface p-3.5">
      <div className="mb-2.5 flex items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-body-strong font-medium text-ink-primary">{label} API key</span>
            {keyUrl && keyUrlLabel && (
              <button
                type="button"
                onClick={() => window.keet.app.openExternal(keyUrl)}
                className={`inline-flex items-center gap-1.5 rounded px-space-3 py-1 font-caption2 font-medium text-accent-text transition-colors hover:text-accent ${FOCUS_RING}`}
              >
                <span>{keyUrlLabel}</span>
                <ExternalLink size={11} strokeWidth={ICON_STROKE} aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="mt-0.5 font-caption2 text-ink-muted">{description}</div>
        </div>
        {status.configured ? (
          <span className="inline-flex items-center gap-1.5 font-caption2 font-medium font-mono">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-state-success" aria-hidden="true" />
            {status.hint}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 font-caption2 font-medium">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink-muted" aria-hidden="true" />
            Not set
          </span>
        )}
      </div>

      {editing ? (
        <div>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Input
                name={`api-key-${provider}`}
                type={showDraft ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                error={Boolean(fieldError)}
                aria-label={`${label} API key`}
                aria-describedby={fieldError ? errId : undefined}
                className="pr-10"
                value={draft}
                placeholder={
                  provider === "nvidia" ? "nvapi-…" : "Paste API key…"
                }
                onChange={(e) => {
                  const next = e.target.value;
                  setDraft(next);
                  if (fieldError) {
                    setFieldError(validateApiKey(provider, next));
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void save();
                }}
              />
              <button
                type="button"
                onClick={() => setShowDraft((v) => !v)}
                className={`absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-primary ${FOCUS_RING}`}
                aria-label={showDraft ? "Hide API key" : "Show API key"}
                title={showDraft ? "Hide API key" : "Show API key"}
              >
                {showDraft ? (
                  <EyeOff size={14} strokeWidth={ICON_STROKE} />
                ) : (
                  <Eye size={14} strokeWidth={ICON_STROKE} />
                )}
              </button>
            </div>
            <Button variant="primary" size="lg" loading={saving} onClick={() => void save()}>
              Save key
            </Button>
            {status.configured && (
              <Button
                variant="ghost"
                size="lg"
                onClick={() => {
                  setDraft("");
                  setShowDraft(false);
                  setFieldError(null);
                  setEditing(false);
                }}
              >
                Cancel
              </Button>
            )}
          </div>
          <FieldMessage id={errId} tone="error" message={fieldError} />
        </div>
      ) : (
        <div className="flex items-center justify-end gap-1.5">
          <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
            Replace
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => setConfirmDisconnectOpen(true)}
            className="text-state-error hover:bg-state-error-soft hover:text-state-error"
          >
            Disconnect
          </Button>
        </div>
      )}

      <Dialog
        open={confirmDisconnectOpen}
        onClose={() => setConfirmDisconnectOpen(false)}
        title={`Disconnect ${label}?`}
        description={
          keyStorageEncrypted === false
            ? `This removes your saved ${label} API key from local settings storage. Eave will not be able to use ${label} until you enter a key again.`
            : `This removes your saved ${label} API key from encrypted local storage. Eave will not be able to use ${label} until you enter a key again.`
        }
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setConfirmDisconnectOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={saving}
              onClick={() => void disconnect()}
            >
              Disconnect
            </Button>
          </>
        }
      />
    </div>
  );
}
