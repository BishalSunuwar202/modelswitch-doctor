// The exposure a --break run records by hand. It must match what the SDK's getExperimentFlag sends
// (node_modules/@flagsmith/nodejs/sdk/index.ts): the variant key ("control" / "haiku"), not the
// flag value ("opus" / "haiku"), plus the experiment id. Flagsmith attributes exposures by variant
// key, so sending the value leaves the control arm with no exposures at all.

// The parts of the SDK's Flag this needs; a structural type so tests don't build SDK objects.
export interface EvaluatedFlag {
  enabled: boolean;
  value?: unknown; // deliberately ignored: the flag value is not the variant key
  variant?: string;
  experiment?: { id: number; inExperiment: boolean };
}

export type ExposurePayload =
  | { ok: true; value: string; metadata: { experiment_id: number } }
  | { ok: false; reason: string };

// Same checks, in the same order, as getExperimentFlag. When one fails the SDK records nothing,
// so this records nothing either rather than guessing a key.
export function exposurePayload(flag: EvaluatedFlag): ExposurePayload {
  if (!flag.enabled) return { ok: false, reason: "feature disabled" };
  if (!flag.experiment) return { ok: false, reason: "no experiment" };
  if (!flag.experiment.inExperiment) return { ok: false, reason: "not enrolled" };
  if (flag.variant === undefined) return { ok: false, reason: "no variant" };
  return { ok: true, value: flag.variant, metadata: { experiment_id: flag.experiment.id } };
}
