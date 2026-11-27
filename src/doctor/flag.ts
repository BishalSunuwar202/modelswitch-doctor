// Real Flagsmith dependencies for `doctor rollout`: the environment-level flag state and the v2
// versioned weight change, both through the shared Management API client.
import { FlagsmithAdmin } from "../shared/flagsmith-admin.js";
import type { FlagState, RolloutDeps } from "./rollout.js";

interface FeatureStateRow {
  identity: number | null;
  feature_segment: number | null;
  enabled: boolean;
  feature_state_value: unknown;
  multivariate_feature_state_values: { multivariate_feature_option: number; percentage_allocation: number }[];
}

// The environment default is the row with no identity and no segment.
export function environmentState(listing: unknown): FlagState {
  const rows = (listing as { results?: FeatureStateRow[] })?.results ?? [];
  const row = rows.find((r) => r.identity === null && r.feature_segment === null);
  if (!row) throw new Error("No environment-level feature state found for the flag.");
  const weights: Record<number, number> = {};
  for (const v of row.multivariate_feature_state_values ?? []) weights[v.multivariate_feature_option] = v.percentage_allocation;
  return { enabled: row.enabled, value: String(row.feature_state_value ?? ""), weights };
}

export function flagsmithRolloutApi(
  admin: FlagsmithAdmin,
  opts: { experimentId: number; featureId: number; optionId: number | undefined; saveSnapshot: () => Promise<string | null> },
): RolloutDeps["api"] {
  let environmentId: number | undefined;
  const flagState = async () => environmentState(await admin.listFeatureStates(opts.featureId));
  return {
    flagState,
    complete: async () => {
      await admin.completeExperiment(opts.experimentId, "control");
    },
    setWeight: async (percent, description) => {
      if (opts.optionId === undefined) throw new Error("No variant option to weight.");
      environmentId ??= (await admin.getEnvironment() as { id: number }).id;
      const current = await flagState(); // copy enabled and value so only the weight changes
      await admin.setVariantWeight({
        environmentId,
        featureId: opts.featureId,
        enabled: current.enabled,
        value: current.value,
        optionId: opts.optionId,
        percent,
        description,
      });
    },
    saveSnapshot: opts.saveSnapshot,
  };
}
