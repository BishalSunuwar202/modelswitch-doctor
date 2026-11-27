import { Flagsmith } from "@flagsmith/nodejs";
import { requireEnv } from "./env.js";

export const PR_MODEL_FLAG = "pr_model";

// Event names the experiment's metrics are built on. The app, the simulator and the Flagsmith
// metrics must all use exactly these strings.
export const EVENTS = {
  copied: "copied_output", // Occurrence: the user copied the description (primary metric)
  cost: "generation_cost", // Mean of value: USD cost of one generation (secondary metric)
} as const;

export type FlagsmithEnv = "development" | "production" | "simulation";

const KEY_VARS: Record<FlagsmithEnv, string> = {
  development: "FLAGSMITH_DEV_SERVER_KEY",
  production: "FLAGSMITH_SERVER_KEY",
  simulation: "FLAGSMITH_SIM_SERVER_KEY",
};

// Reads FLAGSMITH_ENVIRONMENT (default "development", so a forgotten setting can never send
// test traffic to Production). Only the live deploy sets it to "production".
export function flagsmithEnvFromProcess(): FlagsmithEnv {
  const value = process.env.FLAGSMITH_ENVIRONMENT ?? "development";
  if (value === "development" || value === "production" || value === "simulation") {
    return value;
  }
  throw new Error(`FLAGSMITH_ENVIRONMENT must be development, production or simulation (got "${value}").`);
}

export function flagsmithServerKey(env: FlagsmithEnv): string {
  return requireEnv(KEY_VARS[env]);
}

// enableEvents is required for getExperimentFlag, trackEvent and trackExposureEvent.
// Events are buffered and sent every 10 seconds; call close() before the process exits.
export function createFlagsmith(serverKey: string): Flagsmith {
  return new Flagsmith({ environmentKey: serverKey, enableEvents: true });
}
