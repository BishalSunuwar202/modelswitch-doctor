// Simulated users for the Simulation environment's experiment. Each user gets an arm from
// Flagsmith, is shown a real bank output for that arm, sends that output's real cost, and copies
// it with the judge's copy probability. No Claude calls.
// Run: npm run sim -- --prefix sim1 [--count 400] [--seed N] [--break]
//
// --break evaluates with getIdentityFlags (no automatic exposure) and records exposures by hand,
// the same way getExperimentFlag does (see exposure.ts), skipping a random 30% of haiku users to
// cause a sample-ratio mismatch on purpose. Those users still send cost and copy events, the way
// a real exposure-logging bug would.
import { Flag } from "@flagsmith/nodejs";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createFlagsmith, EVENTS, flagsmithServerKey, PR_MODEL_FLAG } from "../shared/flagsmith.js";
import { ARMS, armFromFlagValue, type Arm } from "../shared/models.js";
import { JUDGE_MODEL } from "../bank/judge.js";
import { DATA_DIR, judgedEntries, readBank } from "../bank/store.js";
import { parseSimArgs, type SimArgs } from "./args.js";
import { exposurePayload } from "./exposure.js";
import { createRng, pick } from "./rng.js";

const BREAK_SKIP_RATE = 0.3;
const FLUSH_EVERY = 100; // the SDK buffers up to 1000 events; each user sends 2-3
const RUNS_PATH = path.join(DATA_DIR, "sim-runs.json");

interface ArmStats {
  identities: number;
  exposures: number;
  costEvents: number;
  copies: number;
}

interface SimRun extends SimArgs {
  startedAt: string;
  finishedAt: string | null;
  inExperiment?: number;
  defaultFlags?: number;
  unloggable?: Record<string, number>;
  arms?: Record<Arm, ArmStats>;
}

let args: SimArgs;
try {
  args = parseSimArgs(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const pool = judgedEntries(await readBank(JUDGE_MODEL));
if (pool.length === 0) {
  console.error("data/bank.json has no entry with both arms judged. Run npm run bank:run first.");
  process.exit(1);
}

// Every run needs fresh identities, or Flagsmith reuses their earlier exposures.
const runs: SimRun[] = existsSync(RUNS_PATH) ? JSON.parse(await readFile(RUNS_PATH, "utf8")) : [];
if (runs.some((r) => r.prefix === args.prefix)) {
  console.error(`Prefix "${args.prefix}" was already used (see data/sim-runs.json). Pick a new one.`);
  process.exit(1);
}
// Created before the prefix is recorded, so a missing key doesn't burn the prefix.
const flagsmith = createFlagsmith(flagsmithServerKey("simulation"));

// Recorded before any traffic, so even a crashed run's prefix is never reused.
const record: SimRun = { ...args, startedAt: new Date().toISOString(), finishedAt: null };
runs.push(record);
await writeFile(RUNS_PATH, `${JSON.stringify(runs, null, 2)}\n`);

const rng = createRng(args.seed);
const stats: Record<Arm, ArmStats> = {
  opus: { identities: 0, exposures: 0, costEvents: 0, copies: 0 },
  haiku: { identities: 0, exposures: 0, costEvents: 0, copies: 0 },
};
let inExperiment = 0;
let defaultFlags = 0;
// --break only: identities whose exposure couldn't be logged the SDK's way, by reason.
const unloggable: Record<string, string[]> = {};

console.log(
  `Simulation env: ${args.count} identities ${args.prefix}_0001…, seed ${args.seed}, ${args.broken ? "BROKEN (exposures skipped for 30% of haiku)" : "clean"}, ${pool.length} bank entries.`,
);

try {
  for (let i = 1; i <= args.count; i++) {
    const identifier = `${args.prefix}_${String(i).padStart(4, "0")}`;

    let flag;
    if (args.broken) {
      flag = (await flagsmith.getIdentityFlags(identifier)).getFlag(PR_MODEL_FLAG);
    } else {
      flag = await flagsmith.getExperimentFlag(PR_MODEL_FLAG, identifier); // records the exposure
    }
    const arm = armFromFlagValue(flag.value);
    const enrolled = flag instanceof Flag && flag.experiment?.inExperiment === true;
    if (flag.isDefault) defaultFlags++;
    if (enrolled) inExperiment++;

    const s = stats[arm];
    s.identities++;
    if (args.broken) {
      const skipExposure = arm === "haiku" && rng() < BREAK_SKIP_RATE;
      if (!skipExposure) {
        const exposure = exposurePayload(flag instanceof Flag ? flag : { enabled: flag.enabled });
        if (exposure.ok) {
          flagsmith.trackExposureEvent(PR_MODEL_FLAG, { identifier, value: exposure.value, metadata: exposure.metadata });
          s.exposures++;
        } else {
          (unloggable[exposure.reason] ??= []).push(identifier);
        }
      }
    } else if (enrolled) {
      s.exposures++; // getExperimentFlag records one only for identities in a running experiment
    }

    const output = pick(rng, pool).arms[arm];
    flagsmith.trackEvent(EVENTS.cost, { identifier, value: output.usd });
    s.costEvents++;
    if (rng() < output.judge!.copyProbability) {
      flagsmith.trackEvent(EVENTS.copied, { identifier });
      s.copies++;
    }

    if (i % FLUSH_EVERY === 0) {
      await flagsmith.flushEvents();
      console.log(`  ${i}/${args.count} sent`);
    }
  }
} catch (error) {
  // Generic on purpose: never print request details, which can include the key.
  console.error(`Stopped: a Flagsmith call failed (${error instanceof Error ? error.name : "error"}). Events sent so far are flushed below.`);
  process.exitCode = 1;
} finally {
  await flagsmith.close();
}

const unloggableCounts = Object.fromEntries(Object.entries(unloggable).map(([reason, ids]) => [reason, ids.length]));
Object.assign(record, { finishedAt: new Date().toISOString(), inExperiment, defaultFlags, unloggable: unloggableCounts, arms: stats });
await writeFile(RUNS_PATH, `${JSON.stringify(runs, null, 2)}\n`);

console.log("---");
for (const arm of Object.keys(ARMS) as Arm[]) {
  const s = stats[arm];
  const rate = s.identities ? ((s.copies / s.identities) * 100).toFixed(1) : "-";
  console.log(
    `${arm.padEnd(6)} identities ${String(s.identities).padStart(4)}  exposures ${String(s.exposures).padStart(4)}  ` +
      `cost events ${String(s.costEvents).padStart(4)}  copies ${String(s.copies).padStart(4)}  copy rate ${rate}%`,
  );
}
const events = (Object.values(stats) as ArmStats[]).reduce((n, s) => n + s.exposures + s.costEvents + s.copies, 0);
console.log(`Events sent: ${events} (exposures + cost + copies). In a running experiment: ${inExperiment}/${args.count}.`);
for (const [reason, ids] of Object.entries(unloggable)) {
  const shown = ids.slice(0, 10).join(", ");
  console.log(`WARNING: ${ids.length} exposures not sent (${reason}): ${shown}${ids.length > 10 ? ", …" : ""}`);
}
if (defaultFlags > 0) console.log(`WARNING: ${defaultFlags} identities got a default flag; is ${PR_MODEL_FLAG} set up in Simulation?`);
if (inExperiment === 0) console.log("WARNING: no identity was in a running experiment, so Flagsmith won't attribute these events to one.");
