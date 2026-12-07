import type {
  CareerRecoveryState,
  PendingCvImportState,
  UnsavedCvDraftState,
} from "@shared/careerLifecycle";

export type { CareerRecoveryState, PendingCvImportState, UnsavedCvDraftState };

export const UNSAVED_CV_DRAFT_STORAGE_KEY = "eave:unsaved-cv-draft:v1";
export const SELECTED_CV_VERSION_STORAGE_KEY = "eave:career:selected-cv:v1";
export const PENDING_CV_IMPORT_STORAGE_KEY = "eave:career:pending-cv-import:v1";

const PENDING_IMPORT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function getCareerRecoveryBridge():
  | {
      getRecovery?: () => Promise<CareerRecoveryState>;
      saveUnsavedDraft?: (draft: UnsavedCvDraftState) => Promise<CareerRecoveryState>;
      clearUnsavedDraft?: (draftId?: string) => Promise<CareerRecoveryState>;
      savePendingImport?: (pending: PendingCvImportState) => Promise<CareerRecoveryState>;
      clearPendingImport?: () => Promise<CareerRecoveryState>;
    }
  | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as { keet?: { career?: Record<string, unknown> } }).keet?.career as
    | {
        getRecovery?: () => Promise<CareerRecoveryState>;
        saveUnsavedDraft?: (draft: UnsavedCvDraftState) => Promise<CareerRecoveryState>;
        clearUnsavedDraft?: (draftId?: string) => Promise<CareerRecoveryState>;
        savePendingImport?: (pending: PendingCvImportState) => Promise<CareerRecoveryState>;
        clearPendingImport?: () => Promise<CareerRecoveryState>;
      }
    | undefined;
}

export function readUnsavedCvDraft(): UnsavedCvDraftState | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(UNSAVED_CV_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<UnsavedCvDraftState>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.draftId !== "string" ||
      typeof parsed.draftName !== "string" ||
      typeof parsed.contentMarkdown !== "string" ||
      typeof parsed.savedAt !== "number"
    ) {
      return null;
    }
    return {
      draftId: parsed.draftId,
      draftName: parsed.draftName,
      contentMarkdown: parsed.contentMarkdown,
      baseUpdatedAt: typeof parsed.baseUpdatedAt === "number" ? parsed.baseUpdatedAt : 0,
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

export function writeUnsavedCvDraft(draft: UnsavedCvDraftState): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(UNSAVED_CV_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    }
  } catch {
    // Ignore storage quota or restricted context errors.
  }
  const bridge = getCareerRecoveryBridge();
  if (bridge?.saveUnsavedDraft && draft.contentMarkdown.trim()) {
    void bridge.saveUnsavedDraft(draft).catch(() => {});
  }
}

export async function flushUnsavedCvDraft(draft: UnsavedCvDraftState): Promise<void> {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(UNSAVED_CV_DRAFT_STORAGE_KEY, JSON.stringify(draft));
    }
  } catch {
    // Ignore storage quota or restricted context errors.
  }
  const bridge = getCareerRecoveryBridge();
  if (bridge?.saveUnsavedDraft && draft.contentMarkdown.trim()) {
    try {
      await bridge.saveUnsavedDraft(draft);
    } catch {
      // Ignore during teardown or transient save errors.
    }
  }
}

export function clearUnsavedCvDraft(expectedDraftId?: string): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(UNSAVED_CV_DRAFT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
  const bridge = getCareerRecoveryBridge();
  if (bridge?.clearUnsavedDraft) {
    void bridge.clearUnsavedDraft(expectedDraftId).catch(() => {});
  }
}

export function readSelectedCvVersionId(): string | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(SELECTED_CV_VERSION_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function writeSelectedCvVersionId(versionId: string): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    if (!versionId.trim()) {
      window.localStorage.removeItem(SELECTED_CV_VERSION_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(SELECTED_CV_VERSION_STORAGE_KEY, versionId.trim());
  } catch {
    // Ignore storage errors.
  }
}

export function clearSelectedCvVersionId(): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.removeItem(SELECTED_CV_VERSION_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function readPendingCvImport(): PendingCvImportState | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    const raw = window.localStorage.getItem(PENDING_CV_IMPORT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingCvImportState>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.fileName !== "string" ||
      !parsed.fileName.trim() ||
      (parsed.mode !== "local" && parsed.mode !== "ai") ||
      typeof parsed.savedAt !== "number"
    ) {
      return null;
    }
    if (Date.now() - parsed.savedAt > PENDING_IMPORT_MAX_AGE_MS) {
      return null;
    }
    return {
      fileName: parsed.fileName,
      mode: parsed.mode,
      savedAt: parsed.savedAt,
      ...(typeof parsed.stagingId === "string" && parsed.stagingId
        ? { stagingId: parsed.stagingId }
        : {}),
      ...(parsed.format ? { format: parsed.format } : {}),
      ...(typeof parsed.sha256 === "string" && parsed.sha256 ? { sha256: parsed.sha256 } : {}),
      ...(typeof parsed.byteSize === "number" && parsed.byteSize > 0
        ? { byteSize: parsed.byteSize }
        : {}),
      stagedFileAvailable: false,
    };
  } catch {
    return null;
  }
}

export function writePendingCvImport(state: PendingCvImportState): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(PENDING_CV_IMPORT_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {
    // Ignore storage errors.
  }
  const bridge = getCareerRecoveryBridge();
  if (bridge?.savePendingImport) {
    void bridge.savePendingImport(state).catch(() => {});
  }
}

export function clearPendingCvImport(): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(PENDING_CV_IMPORT_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors.
  }
  const bridge = getCareerRecoveryBridge();
  if (bridge?.clearPendingImport) {
    void bridge.clearPendingImport().catch(() => {});
  }
}

/**
 * Reads durable crash-safe recovery state from `career-recovery.json`, falling back
 * to `localStorage` if newer or if running without IPC.
 */
export async function readDurableCareerRecovery(): Promise<CareerRecoveryState> {
  const localDraft = readUnsavedCvDraft();
  const localPending = readPendingCvImport();
  const bridge = getCareerRecoveryBridge();
  if (!bridge?.getRecovery) {
    return {
      version: 1,
      unsavedCvDraft: localDraft,
      pendingCvImport: localPending,
    };
  }
  try {
    const disk = await bridge.getRecovery();
    const diskDraft = disk?.unsavedCvDraft ?? null;
    const chosenDraft =
      diskDraft && (!localDraft || diskDraft.savedAt >= localDraft.savedAt)
        ? diskDraft
        : localDraft;
    if (chosenDraft && typeof window !== "undefined" && window.localStorage) {
      try {
        window.localStorage.setItem(UNSAVED_CV_DRAFT_STORAGE_KEY, JSON.stringify(chosenDraft));
      } catch {
        // Ignore mirror failure.
      }
    }
    const diskPending = disk?.pendingCvImport ?? null;
    const chosenPending =
      diskPending && (!localPending || diskPending.savedAt >= localPending.savedAt)
        ? diskPending
        : localPending;
    return {
      version: 1,
      unsavedCvDraft: chosenDraft,
      pendingCvImport: chosenPending,
      careerRecoveredFromBackup: Boolean(disk?.careerRecoveredFromBackup),
    };
  } catch {
    return {
      version: 1,
      unsavedCvDraft: localDraft,
      pendingCvImport: localPending,
    };
  }
}
