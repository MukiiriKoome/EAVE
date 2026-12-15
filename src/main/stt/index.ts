import type { SttTranscribeRequest, SttTranscribeResult } from "../../shared/types";
import { getSettings } from "../settings";
import { executeCloudSttRequest } from "./coordinator";

export {
  CLOUD_STT_ENDPOINTS,
  createCloudSttCoordinator,
  executeCloudSttRequest,
  resolveCloudSttModel,
  resolveFireworksSttUrl,
} from "./coordinator";

/**
 * Cloud transcription of a single utterance (WAV). Local Whisper runs entirely
 * in the renderer worker and never reaches here.
 */
export async function transcribeCloud(
  req: SttTranscribeRequest,
  callerSignal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<SttTranscribeResult> {
  return executeCloudSttRequest(
    req,
    {
      getApiKey: (keyName) => getSettings().apiKeys[keyName] || "",
      getAllSecrets: () =>
        Object.values(getSettings().apiKeys).filter(
          (v): v is string => typeof v === "string" && v.trim().length > 0,
        ),
    },
    callerSignal,
    fetchFn,
  );
}
