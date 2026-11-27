import { Flagsmith } from "@flagsmith/nodejs";

export const PR_MODEL_FLAG = "pr_model";

// Event names the experiment's metrics are built on. The app, the simulator and the Flagsmith
// metrics must all use exactly these strings.
export const EVENTS = {
  copied: "copied_output", // Occurrence: the user copied the description (primary metric)
  cost: "generation_cost", // Mean of value: USD cost of one generation (secondary metric)
} as const;

// enableEvents is required for getExperimentFlag, trackEvent and trackExposureEvent.
// Events are buffered and sent every 10 seconds; call close() before the process exits.
export function createFlagsmith(serverKey: string): Flagsmith {
  return new Flagsmith({ environmentKey: serverKey, enableEvents: true });
}
