import { useMemo, useState, useRef, useEffect } from "react";
import { semanticClasses } from "../lib/tokens";
import {
  ChevronDown,
  Download,
  Edit,
  FileText,
  ICON_STROKE,
  Plus,
  Printer,
  Sparkles,
} from "../components/icons";
import { Button, Popover, Tooltip } from "../components/ui";
import type { MasterCVDraft } from "@shared/career";
import type { CareerProfileUnion } from "@shared/career";
import { isMasterProfile } from "@shared/career";

interface CVToolbarProps {
  /** Current career profile (for getting available versions) */
  career: CareerProfileUnion;
  /** Currently selected CV draft */
  selectedVersion: MasterCVDraft | null;
  /** Callback when version changes */
  onVersionChange: (version: MasterCVDraft | "master") => void;
  /** Callback to open Create Version panel */
  onCreateVersion: () => void;
  /** Callback to open Edit CV panel */
  onEditCV: () => void;
  /** Callback to open Improve with AI panel */
  onImproveWithAI: () => void;
  /** Callback to export PDF */
  onExportPDF: () => void;
  /** Callback to print */
  onPrint: () => void;
  /** Callback to export markdown */
  onExportMarkdown: () => void;
  /** Whether AI is ready */
  aiReady: boolean;
  /** Whether any operation is running */
  running: boolean;
}

/** Type for version items in the selector */
interface VersionItem {
  id: string;
  label: string;
  kind: "master" | "tailored" | "specialized";
  isMaster: boolean;
}

export function CVToolbar({
  career,
  selectedVersion,
  onVersionChange,
  onCreateVersion,
  onEditCV,
  onImproveWithAI,
  onExportPDF,
  onPrint,
  onExportMarkdown,
  aiReady,
  running,
}: CVToolbarProps): JSX.Element {
  const [versionPopoverOpen, setVersionPopoverOpen] = useState(false);
  const [exportPopoverOpen, setExportPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  // Build version list from career data
  const versions = useMemo(() => {
    const items: VersionItem[] = [];

    // Only access cvDrafts if it's a MasterProfile (v2)
    const cvDrafts = isMasterProfile(career) ? career.cvDrafts : undefined;

    // Add Master CV option
    const hasMasterDraft = cvDrafts?.some(v => v.kind === "master" && v.status !== "archived");
    if (hasMasterDraft || cvDrafts?.length) {
      items.push({
        id: "master",
        label: "Master CV",
        kind: "master",
        isMaster: true,
      });
    }

    // Add tailored versions
    const tailoredVersions = cvDrafts?.filter(v => v.kind === "tailored" && v.status !== "archived") || [];
    tailoredVersions.forEach((v) => {
      items.push({
        id: v.id,
        label: v.name,
        kind: "tailored",
        isMaster: false,
      });
    });

    // Add specialized versions
    const specializedVersions = cvDrafts?.filter(v => v.kind === "specialized" && v.status !== "archived") || [];
    specializedVersions.forEach((v) => {
      const specialtyLabel = v.specialty ? ` (${v.specialty})` : "";
      items.push({
        id: v.id,
        label: `${v.name}${specialtyLabel}`,
        kind: "specialized",
        isMaster: false,
      });
    });

    return items;
  }, [career]);

  const currentVersionLabel = useMemo(() => {
    if (!selectedVersion) return "Master CV";
    return selectedVersion.name;
  }, [selectedVersion]);

  // Close popovers on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setVersionPopoverOpen(false);
      }
      if (exportRef.current && !exportRef.current.contains(event.target as Node)) {
        setExportPopoverOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleVersionSelect = (version: VersionItem | "master") => {
    if (version === "master" || version.isMaster) {
      onVersionChange("master");
    } else {
      const cvDrafts = isMasterProfile(career) ? career.cvDrafts : undefined;
      const draft = cvDrafts?.find(v => v.id === version.id);
      if (draft) onVersionChange(draft);
    }
    setVersionPopoverOpen(false);
  };

  return (
    <div
      className={`flex flex-wrap items-center gap-2 ${semanticClasses.bg.elevated} ${semanticClasses.border.subtle} rounded-xl p-2 shadow-lg`}
      role="toolbar"
      aria-label="CV actions"
    >
      {/* Version Selector */}
      <div className="relative" ref={popoverRef}>
        <Popover
          open={versionPopoverOpen}
          onClose={() => setVersionPopoverOpen(false)}
          align="right"
          widthClass="w-[280px]"
          ariaLabel="Select CV version"
        >
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="flex items-center gap-1.5 min-w-[160px] justify-between"
            onClick={() => setVersionPopoverOpen(!versionPopoverOpen)}
            aria-expanded={versionPopoverOpen}
            aria-haspopup="listbox"
          >
            <FileText size={14} strokeWidth={ICON_STROKE} aria-hidden="true" />
            <span className="truncate flex-1 text-left">{currentVersionLabel}</span>
            <ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden="true" className="shrink-0" />
          </Button>

          <div className="py-1" role="listbox" aria-label="CV versions">
            {versions.map((version) => (
              <Button
                key={version.id}
                type="button"
                role="option"
                aria-selected={version.id === (selectedVersion?.id ?? "master")}
                variant="ghost"
                size="sm"
                className={`w-full justify-start gap-2 ${version.id === (selectedVersion?.id ?? "master") ? "bg-accent-tint text-accent-text" : ""}`}
                onClick={() => handleVersionSelect(version)}
              >
                <span className="flex items-center gap-2 flex-1">
                  {version.kind === "master" && <FileText size={13} strokeWidth={ICON_STROKE} aria-hidden="true" className="text-accent-text" />}
                  {version.kind === "tailored" && <FileText size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                  {version.kind === "specialized" && <Sparkles size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />}
                  <span className="truncate">{version.label}</span>
                  {version.id === (selectedVersion?.id ?? "master") && <span className="ml-auto text-xs text-accent-text">✓</span>}
                </span>
              </Button>
            ))}
            {versions.length === 0 && (
              <div className="px-3 py-2 text-center text-ink-muted text-sm">
                No versions yet. Create your Master CV first.
              </div>
            )}
          </div>
        </Popover>
      </div>

      <div className="w-px h-6 bg-border-subtle mx-1" aria-hidden="true" />

      {/* Primary Actions */}
      <Tooltip label="Create new tailored or specialized version" side="top">
        <Button
          type="button"
          variant="primary"
          size="sm"
          className="gap-1.5"
          onClick={onCreateVersion}
          disabled={running}
        >
          <Plus size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
          <span>Create Version</span>
        </Button>
      </Tooltip>

      <Tooltip label="Edit CV sections" side="top">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="gap-1.5"
          onClick={onEditCV}
          disabled={running}
        >
          <Edit size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
          <span>Edit CV</span>
        </Button>
      </Tooltip>

      <Tooltip label="Improve with AI" side="top">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="gap-1.5"
          onClick={onImproveWithAI}
          disabled={running || !aiReady}
        >
          <Sparkles size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
          <span>Improve with AI</span>
        </Button>
      </Tooltip>

      <div className="w-px h-6 bg-border-subtle mx-1" aria-hidden="true" />

      {/* Export Menu */}
      <div className="relative" ref={exportRef}>
        <Popover
          open={exportPopoverOpen}
          onClose={() => setExportPopoverOpen(false)}
          align="right"
          widthClass="w-[180px]"
          ariaLabel="Export options"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="flex items-center gap-1.5"
            onClick={() => setExportPopoverOpen(!exportPopoverOpen)}
            aria-expanded={exportPopoverOpen}
            aria-haspopup="menu"
          >
            <Download size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
            <span>Export</span>
            <ChevronDown size={12} strokeWidth={ICON_STROKE} aria-hidden="true" className="ml-0.5" />
          </Button>

          <div className="py-1" role="menu">
            <Button
              type="button"
              role="menuitem"
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-2"
              onClick={() => { onExportMarkdown(); setExportPopoverOpen(false); }}
            >
              <FileText size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              <span>Markdown (.md)</span>
            </Button>
            <Button
              type="button"
              role="menuitem"
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-2"
              onClick={() => { onExportPDF(); setExportPopoverOpen(false); }}
            >
              <FileText size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              <span>PDF</span>
            </Button>
            <Button
              type="button"
              role="menuitem"
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-2"
              onClick={() => { onPrint(); setExportPopoverOpen(false); }}
            >
              <Printer size={13} strokeWidth={ICON_STROKE} aria-hidden="true" />
              <span>Print</span>
            </Button>
          </div>
        </Popover>
      </div>
    </div>
  );
}