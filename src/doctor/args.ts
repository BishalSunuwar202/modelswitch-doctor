// Flags for `npm run doctor`. Pure so every rejection is tested without touching Flagsmith.
import { parseArgs } from "node:util";
import type { FlagsmithEnv } from "../shared/flagsmith.js";

export const USAGE = `Usage: npm run doctor -- <check|explain|rollout> <experimentId> [options]

  check      Rules-only verdict: BROKEN, NEED_MORE_DATA, SHIP_VARIANT or KEEP_CONTROL. No Claude call.
  explain    Plain-English diagnosis from Claude (one call, about $0.03).
  rollout    Carries out the verdict after you type yes at each step.

Options:
  --env sim|prod|dev    Flagsmith environment (default sim)
  --refresh             Ask Flagsmith to recompute exposures and results first
  --json                check: print every number as JSON.
                        explain: print the JSON it would send and stop (no Claude call, free).
  --dry-run             rollout: print every step, call nothing
  --override "<reason>" rollout: take the ship path although the verdict is KEEP_CONTROL (logged; demo only)
  --rollback            rollout: set the variant weight back to 0%`;

export class UsageError extends Error {
  override name = "UsageError";
}

export type Command = "check" | "explain" | "rollout";

export interface DoctorArgs {
  command: Command;
  id: number;
  env: FlagsmithEnv;
  json: boolean;
  refresh: boolean;
  dryRun: boolean;
  override: string | null;
  rollback: boolean;
}

const COMMANDS: readonly Command[] = ["check", "explain", "rollout"];
const ENVS: Record<string, FlagsmithEnv> = { sim: "simulation", prod: "production", dev: "development" };
const ID = /^[1-9]\d{0,8}$/;
export const MAX_OVERRIDE_LENGTH = 200;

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
  if (command === undefined) throw new UsageError("Missing command: check, explain or rollout.");
  if (!COMMANDS.includes(command as Command)) throw new UsageError(`Unknown command "${command}": use check, explain or rollout.`);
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
  };
}
