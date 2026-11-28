// Flags for `npm run doctor`. Pure so every rejection is tested without touching Flagsmith.
import { basename } from "node:path";
import { parseArgs } from "node:util";
import type { FlagsmithEnv } from "../shared/flagsmith.js";

export const USAGE = `Usage: npm run doctor -- <check|explain|rollout> <experimentId> [options]
       npm run doctor -- replay <snapshot.json> [--json] [--margin <points>]

  check      Rules-only verdict: BROKEN, NEED_MORE_DATA, SHIP_VARIANT or KEEP_CONTROL. No Claude call.
  explain    Plain-English diagnosis from Claude (one call, about $0.03).
  rollout    Carries out the verdict after you type yes at each step.
  replay     The check report from a saved snapshot, plus what rollout would do. Offline: needs no
             API keys, calls nothing. Try data/snapshots/simulation-experiment-1434.json.

Options:
  --env sim|prod|dev    Flagsmith environment (default sim)
  --margin <points>     How many percentage points worse the variant's primary metric may be and
                        still ship (default 3). Set it before you look at the results.
  --refresh             Ask Flagsmith to recompute exposures and results first
  --json                check, replay: print every number as JSON.
                        explain: print the JSON it would send and stop (no Claude call, free).
  --dry-run             rollout: print every step, call nothing
  --override "<reason>" rollout: take the ship path although the verdict is KEEP_CONTROL (logged; demo only)
  --rollback            rollout: set the variant weight back to 0%`;

export class UsageError extends Error {
  override name = "UsageError";
}

export type Command = "check" | "explain" | "rollout";

// check, explain and rollout read Flagsmith; replay reads only a file.
export interface LiveArgs {
  command: Command;
  id: number;
  env: FlagsmithEnv;
  json: boolean;
  refresh: boolean;
  dryRun: boolean;
  override: string | null;
  rollback: boolean;
  marginPoints: number; // negative: the drop the variant may show, e.g. -3
}
export interface ReplayArgs {
  command: "replay";
  file: string;
  json: boolean;
  marginPoints: number;
}
export type DoctorArgs = LiveArgs | ReplayArgs;

const COMMANDS: readonly Command[] = ["check", "explain", "rollout"];
const ENVS: Record<string, FlagsmithEnv> = { sim: "simulation", prod: "production", dev: "development" };
const ID = /^[1-9]\d{0,8}$/;
export const MAX_OVERRIDE_LENGTH = 200;
export const DEFAULT_MARGIN = 3;
export const MAX_MARGIN = 50;
const MARGIN = /^\d{1,2}(\.\d)?$/;

// --margin 3 means "the variant may be up to 3 points worse": returned as -3, the CI lower bound
// the variant must beat.
function parseMargin(text: string | undefined): number {
  if (text === undefined) return -DEFAULT_MARGIN;
  const m = Number(text);
  if (!MARGIN.test(text) || !(m > 0) || m > MAX_MARGIN) {
    throw new UsageError(`--margin must be a number of points above 0 and at most ${MAX_MARGIN}, with at most one decimal, such as 3 or 1.5 (got "${text}").`);
  }
  return -m;
}

export function parseDoctorArgs(argv: string[]): DoctorArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: true,
      tokens: true,
      options: {
        env: { type: "string" },
        json: { type: "boolean" },
        refresh: { type: "boolean" },
        "dry-run": { type: "boolean" },
        override: { type: "string" },
        rollback: { type: "boolean" },
        margin: { type: "string" },
      },
    });
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const { values, positionals, tokens } = parsed;

  const seen = new Set<string>();
  for (const t of tokens) {
    if (t.kind !== "option") continue;
    if (seen.has(t.name)) throw new UsageError(`--${t.name} was given twice.`);
    seen.add(t.name);
  }

  const [command, idText, ...extra] = positionals;
  if (command === undefined) throw new UsageError("Missing command: check, explain, rollout or replay.");
  if (command === "replay") return replayArgs(idText, extra, values);
  if (!COMMANDS.includes(command as Command)) {
    throw new UsageError(`Unknown command "${command}": use check, explain, rollout or replay.`);
  }
  if (idText === undefined) throw new UsageError("Missing experiment id.");
  if (!ID.test(idText)) throw new UsageError(`Experiment id must be a positive whole number (got "${idText}").`);
  if (extra.length > 0) throw new UsageError(`Unexpected argument "${extra[0]}".`);
  const cmd = command as Command;

  let env: FlagsmithEnv = "simulation";
  if (values.env !== undefined) {
    const mapped = ENVS[values.env];
    if (!mapped) throw new UsageError(`--env must be sim, prod or dev (got "${values.env}").`);
    env = mapped;
  }

  if (values.json && cmd === "rollout") throw new UsageError("--json works with check and explain only.");
  for (const flag of ["dry-run", "override", "rollback"] as const) {
    if (values[flag] !== undefined && cmd !== "rollout") throw new UsageError(`--${flag} works with rollout only.`);
  }

  let override: string | null = null;
  if (values.override !== undefined) {
    override = values.override.trim();
    if (override === "") throw new UsageError('--override needs a reason, for example --override "demo of the ship path".');
    if (override.length > MAX_OVERRIDE_LENGTH) throw new UsageError(`--override reason must be at most ${MAX_OVERRIDE_LENGTH} characters.`);
  }
  if (values.rollback && override !== null) throw new UsageError("--rollback can't be combined with --override.");

  return {
    command: cmd,
    id: Number(idText),
    env,
    json: values.json ?? false,
    refresh: values.refresh ?? false,
    dryRun: values["dry-run"] ?? false,
    override,
    rollback: values.rollback ?? false,
    marginPoints: parseMargin(values.margin as string | undefined),
  };
}

function replayArgs(file: string | undefined, extra: string[], values: Record<string, string | boolean | undefined>): ReplayArgs {
  if (file === undefined || file === "") throw new UsageError("Missing snapshot file, for example data/snapshots/simulation-experiment-1434.json.");
  if (extra.length > 0) throw new UsageError(`Unexpected argument "${extra[0]}": replay takes one file.`);
  if (!/^.+\.json$/.test(basename(file))) throw new UsageError(`Snapshot file must end in .json (got "${file}").`);
  for (const flag of ["env", "refresh", "dry-run", "override", "rollback"]) {
    if (values[flag] !== undefined) throw new UsageError(`--${flag} doesn't apply to replay: it reads only the snapshot file.`);
  }
  return { command: "replay", file, json: values.json === true, marginPoints: parseMargin(values.margin as string | undefined) };
}
