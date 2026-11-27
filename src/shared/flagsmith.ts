import { Flagsmith } from "@flagsmith/nodejs";

export const PR_MODEL_FLAG = "pr_model";

// enableEvents is required for getExperimentFlag, trackEvent and trackExposureEvent.
// Events are buffered and sent every 10 seconds; call close() before the process exits.
export function createFlagsmith(serverKey: string): Flagsmith {
  return new Flagsmith({ environmentKey: serverKey, enableEvents: true });
}
