import { FileText, ICON_STROKE, RotateCcw, Upload } from "../components/icons";
import { Button, Card } from "../components/ui";

interface EmptyCvStateCardProps {
  title?: string;
  description?: string;
  primaryLabel?: string;
  onPrimary: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
  tertiaryLabel?: string;
  onTertiary?: () => void;
  archivedCount?: number;
  onRestoreArchived?: () => void;
  compact?: boolean;
  className?: string;
}

/**
 * Calm, consistent empty CV state shared across CV Studio, Interview Prep, Live Interview Setup,
 * and Settings so Eave never renders an empty dropdown or fabricated Master CV.
 */
export function EmptyCvStateCard({
  title = "No CV added yet",
  description = "Upload a PDF, DOCX, or TXT resume to extract your details locally while keeping your original file untouched.",
  primaryLabel = "Add your CV",
  onPrimary,
  secondaryLabel,
  onSecondary,
  tertiaryLabel,
  onTertiary,
  archivedCount = 0,
  onRestoreArchived,
  compact = false,
  className = "",
}: EmptyCvStateCardProps): JSX.Element {
  return (
    <Card
      variant="tint"
      className={`${compact ? "p-4 space-y-3" : "p-6 space-y-4"} ${className}`.trim()}
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line-subtle bg-bg-surface text-accent-text">
          <FileText size={compact ? 16 : 18} strokeWidth={ICON_STROKE} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <h3
            className={`${compact ? "font-body-strong" : "font-title3 font-semibold"} text-ink-primary text-pretty`}
          >
            {title}
          </h3>
          <p className="font-caption1 text-ink-secondary leading-relaxed">{description}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={onPrimary}>
          <Upload size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
          <span>{primaryLabel}</span>
        </Button>
        {secondaryLabel && onSecondary && (
          <Button variant="secondary" size="sm" onClick={onSecondary}>
            <span>{secondaryLabel}</span>
          </Button>
        )}
        {archivedCount > 0 && onRestoreArchived && (
          <Button variant="ghost" size="sm" onClick={onRestoreArchived}>
            <RotateCcw size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
            <span>
              Restore archived ({archivedCount})
            </span>
          </Button>
        )}
        {tertiaryLabel && onTertiary && (
          <Button variant="ghost" size="sm" onClick={onTertiary}>
            <span>{tertiaryLabel}</span>
          </Button>
        )}
      </div>
    </Card>
  );
}
