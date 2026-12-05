import { randomUUID } from "node:crypto";
import {
  STT_MODEL_SUGGESTIONS,
  type SttProviderId,
  type SttTranscribeRequest,
  type SttTranscribeResult,
} from "../../shared/types";

export const CLOUD_STT_ENDPOINTS: Record<
  "openai" | "groq",
  { url: string; keyName: "openai" | "groq"; defaultModel: string }
> = {
  openai: {
    url: "https://api.openai.com/v1/audio/transcriptions",
    keyName: "openai",
    defaultModel: "whisper-1",
  },
  groq: {
    url: "https://api.groq.com/openai/v1/audio/transcriptions",
    keyName: "groq",
    defaultModel: "whisper-large-v3-turbo",
  },
};

/**
 * Resolves a provider-compatible cloud STT model ID, rejecting local HuggingFace IDs
 * (`owner/model`) and preset models belonging exclusively to a different STT provider.
 */
export function resolveCloudSttModel(
  provider: SttProviderId,
  requestedModel: string,
  fallbackModel: string,
): string {
  const clean = requestedModel.trim();
  if (!clean || clean.includes("/")) {
    return fallbackModel;
  }
  const ownPresets = STT_MODEL_SUGGESTIONS[provider] ?? [];
  if (ownPresets.includes(clean)) {
    return clean;
  }
  for (const [otherProvider, models] of Object.entries(STT_MODEL_SUGGESTIONS)) {
    if (otherProvider !== provider && models.includes(clean)) {
      return fallbackModel;
    }
  }
  return clean;
}

export interface CloudSttCoordinatorDeps {
  getSenderGeneration: (senderId: number) => number;
  runTranscribe: (req: SttTranscribeRequest, signal: AbortSignal) => Promise<SttTranscribeResult>;
  createId?: () => string;
}

export interface CloudSttCoordinator {
  transcribe: (
    senderId: number,
    req: SttTranscribeRequest,
    isSenderAlive: () => boolean,
  ) => Promise<SttTranscribeResult>;
  cancel: (senderId: number, requestId?: string) => number;
  invalidateSender: (senderId: number) => number;
  abortAll: () => number;
  activeCount: () => number;
}

/**
 * Tracks active main-process cloud STT requests per sender and session generation,
 * ensuring pause/stop cancellation, session invalidation, window destruction, and app quit
 * immediately abort in-flight uploads and block stale late completions.
 */
export function createCloudSttCoordinator(deps: CloudSttCoordinatorDeps): CloudSttCoordinator {
  const active = new Map<
    string,
    { controller: AbortController; senderId: number; sessionGeneration?: number }
  >();
  const makeId = deps.createId ?? (() => randomUUID());

  const makeKey = (senderId: number, requestId: string): string => `${senderId}:${requestId}`;

  const abortByKey = (key: string): boolean => {
    const entry = active.get(key);
    if (!entry) return false;
    entry.controller.abort();
    active.delete(key);
    return true;
  };

  const cancel = (senderId: number, requestId?: string): number => {
    const trimmed = requestId?.trim();
    if (trimmed) {
      return abortByKey(makeKey(senderId, trimmed)) ? 1 : 0;
    }
    let count = 0;
    for (const [key, entry] of active.entries()) {
      if (entry.senderId === senderId) {
        entry.controller.abort();
        active.delete(key);
        count += 1;
      }
    }
    return count;
  };

  const invalidateSender = (senderId: number): number => cancel(senderId);

  const abortAll = (): number => {
    const count = active.size;
    for (const entry of active.values()) {
      entry.controller.abort();
    }
    active.clear();
    return count;
  };

  const transcribe = async (
    senderId: number,
    req: SttTranscribeRequest,
    isSenderAlive: () => boolean,
  ): Promise<SttTranscribeResult> => {
    const currentGen = deps.getSenderGeneration(senderId);
    if (req.sessionGeneration !== undefined && req.sessionGeneration < currentGen) {
      return { text: "", cancelled: true, error: "Cancelled" };
    }
    if (!isSenderAlive()) {
      return { text: "", cancelled: true, error: "Cancelled" };
    }

    const requestId = req.requestId?.trim() || makeId();
    const key = makeKey(senderId, requestId);
    abortByKey(key);

    const controller = new AbortController();
    active.set(key, {
      controller,
      senderId,
      sessionGeneration: req.sessionGeneration,
    });

    try {
      const result = await deps.runTranscribe(req, controller.signal);
      const stillCurrent =
        !controller.signal.aborted &&
        isSenderAlive() &&
        (req.sessionGeneration === undefined ||
          req.sessionGeneration >= deps.getSenderGeneration(senderId));

      if (!stillCurrent || result.cancelled) {
        return { text: "", cancelled: true, error: "Cancelled" };
      }
      return result;
    } catch {
      if (controller.signal.aborted || !isSenderAlive()) {
        return { text: "", cancelled: true, error: "Cancelled" };
      }
      return {
        text: "",
        error: "Eave couldn't finish speech transcription. Check Speech recognition settings.",
      };
    } finally {
      if (active.get(key)?.controller === controller) {
        active.delete(key);
      }
    }
  };

  return {
    transcribe,
    cancel,
    invalidateSender,
    abortAll,
    activeCount: () => active.size,
  };
}
