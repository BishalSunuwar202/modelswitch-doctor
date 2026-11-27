// Reads an experiment through the Management API in the same shape `npm run check:experiment` saves,
// so the fixtures in data/snapshots/ and live data go through identical code.
import type { FlagsmithEnv } from "../shared/flagsmith.js";
import { FlagsmithAdmin, FlagsmithAdminError } from "../shared/flagsmith-admin.js";
import type { Snapshot } from "./verdict.js";

const REFRESH_WAIT_MS = 20_000;

// Asks Flagsmith to recompute. A 429 (refresh allowed about every 5 minutes) is not an error:
// the existing results are used and their as_of is printed with the report.
async function refresh(admin: FlagsmithAdmin, id: number, log: (line: string) => void): Promise<void> {
  let requested = false;
  for (const [what, call] of [
    ["exposures", () => admin.refreshExposures(id)],
    ["results", () => admin.refreshResults(id)],
  ] as const) {
    try {
      await call();
      requested = true;
    } catch (err) {
      if (err instanceof FlagsmithAdminError && err.status === 429) {
        log(`Refresh of ${what} is rate-limited by Flagsmith; using the existing ${what}.`);
      } else {
        throw err;
      }
    }
  }
  if (requested) {
    log(`Refresh requested; waiting ${REFRESH_WAIT_MS / 1000} s for Flagsmith to compute.`);
    await new Promise((resolve) => setTimeout(resolve, REFRESH_WAIT_MS));
  }
}

export async function loadSnapshot(
  admin: FlagsmithAdmin,
  env: FlagsmithEnv,
  id: number,
  opts: { refresh: boolean; log: (line: string) => void },
): Promise<Snapshot> {
  if (opts.refresh) await refresh(admin, id, opts.log);
  const [experiment, exposures, results] = await Promise.all([
    admin.getExperiment(id),
    admin.getExposures(id),
    admin.getResults(id),
  ]);
  const snapshot = { env, takenAt: new Date().toISOString(), experiment, exposures, results } as unknown as Snapshot;
  if (!snapshot.results?.results?.payload?.metrics) {
    throw new Error(`Experiment ${id} has no computed results yet. Try again with --refresh in a few minutes.`);
  }
  return snapshot;
}
