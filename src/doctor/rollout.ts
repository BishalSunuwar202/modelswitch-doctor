// `doctor rollout`: carries out the verdict, one approved step at a time. It never overrides the
// verdict silently: BROKEN and NEED_MORE_DATA are refused, and --override (demo only) can only turn
// KEEP_CONTROL into the ship path, and it is logged.
//   KEEP_CONTROL  complete the experiment with rollout_decision=control.
//   SHIP_VARIANT  complete with control (users keep the control value), then ramp the variant
//                 weight 10 → 50 → 100 through new published feature versions.
//   --rollback    set the variant weight back to 0, whatever the verdict.
// Every step shows the flag state and the rollback command, then asks for "yes" ("production" on
// Production). A non-TTY stdin can't approve. --dry-run prints every step and writes nothing.
import type { FlagsmithEnv } from "../shared/flagsmith.js";
import type { LogRow } from "./log.js";
import type { Report } from "./verdict.js";

export const RAMP = [10, 50, 100] as const;
const ENV_FLAG: Record<FlagsmithEnv, string> = { simulation: "sim", production: "prod", development: "dev" };
const RAMP_NOTE =
  "Flagsmith records rollout_decision=control because the ramp happens after the experiment ends.";

export interface FlagState {
  enabled: boolean;
  value: string;
  weights: Record<number, number>; // multivariate option id → percent
}

export interface RolloutDeps {
  api: {
    flagState(): Promise<FlagState>;
    complete(): Promise<void>; // completeExperiment(id, "control")
    setWeight(percent: number, description: string): Promise<void>;
    saveSnapshot(): Promise<string | null>; // path if a new snapshot was written
  };
  prompt: { isTTY: boolean; ask(question: string): Promise<string> };
  log(row: LogRow): Promise<void>;
  out(line: string): void;
  now?: () => Date;
}

export interface RolloutContext {
  report: Report;
  env: FlagsmithEnv;
  id: number;
  dryRun: boolean;
  override: string | null;
  rollback: boolean;
}

type Step = { kind: "complete" } | { kind: "weight"; percent: number };
export type Plan =
  | { kind: "refuse"; reason: string }
  | { kind: "noop"; reason: string }
  | { kind: "steps"; path: "keep" | "ship" | "rollback"; steps: Step[] };

export function planRollout(c: RolloutContext, currentWeight: number): Plan {
  const r = c.report;
  const completed = r.experiment.status === "completed";
  if (c.rollback) {
    return currentWeight === 0
      ? { kind: "noop", reason: "The variant weight is already 0%." }
      : { kind: "steps", path: "rollback", steps: [{ kind: "weight", percent: 0 }] };
  }
  if (r.verdict === "BROKEN" || r.verdict === "NEED_MORE_DATA") {
    return {
      kind: "refuse",
      reason: `Verdict is ${r.verdict}: ${r.reason} Rollout refuses this verdict, and --override can't unlock it.`,
    };
  }
  const ship = r.verdict === "SHIP_VARIANT" || c.override !== null;
  if (!ship) {
    return completed
      ? { kind: "noop", reason: `Experiment ${c.id} is already completed (rollout_decision=${r.experiment.rolloutDecision ?? "unknown"}).` }
      : { kind: "steps", path: "keep", steps: [{ kind: "complete" }] };
  }
  if (r.arms.variants.length !== 1) return { kind: "refuse", reason: "The ship path needs exactly one variant." };
  const steps: Step[] = completed ? [] : [{ kind: "complete" }];
  for (const percent of RAMP) if (percent > currentWeight) steps.push({ kind: "weight", percent });
  if (steps.length === 0) return { kind: "noop", reason: `The variant already serves 100%.` };
  return { kind: "steps", path: "ship", steps };
}

export async function runRollout(c: RolloutContext, deps: RolloutDeps): Promise<number> {
  const { api, prompt, out } = deps;
  const now = () => (deps.now ?? (() => new Date()))().toISOString();
  const r = c.report;
  const variant = r.arms.variants[0];
  const optionId = r.feature.options.find((o) => o.key === variant)?.id;
  const rollbackCmd = `npm run doctor -- rollout ${c.id} --env ${ENV_FLAG[c.env]} --rollback`;
  const expected = c.env === "production" ? "production" : "yes";
  const log = (step: string, action: string, approval: string, result: string) =>
    deps.log({ time: now(), env: c.env, experiment: c.id, step, action, approval, result });

  const weightOf = (s: FlagState) => (optionId === undefined ? 0 : (s.weights[optionId] ?? 0));
  const describe = (s: FlagState) => {
    const w = weightOf(s);
    return `${r.feature.name} on ${c.env}: ${s.enabled ? "enabled" : "disabled"}, value "${s.value}" · control ${100 - w}%, ${variant ?? "variant"} ${w}%`;
  };

  let state = await api.flagState();
  const plan = planRollout(c, weightOf(state));
  out(`Verdict: ${r.verdict}. ${r.reason}`);
  if (plan.kind === "refuse") {
    out(`Refused. ${plan.reason}`);
    await log("plan", "rollout", "none", `refused: ${plan.reason}`);
    return 1;
  }
  if (plan.kind === "noop") {
    out(plan.reason);
    await log("plan", "rollout", "none", `nothing to do: ${plan.reason}`);
    return 0;
  }

  const total = plan.steps.length;
  out(`Plan (${plan.path}${c.dryRun ? ", dry run" : ""}), ${total} step${total === 1 ? "" : "s"}:`);
  plan.steps.forEach((s, i) => out(`  ${i + 1}. ${s.kind === "complete" ? `complete experiment ${c.id} with rollout_decision=control` : `set ${variant} weight to ${s.percent}%`}`));
  if (plan.path === "ship") out(RAMP_NOTE);
  if (c.override !== null && r.verdict !== "SHIP_VARIANT") {
    out(`OVERRIDE: the verdict is ${r.verdict}; taking the ship path anyway because: ${c.override}`);
    await log("plan", `ship path against verdict ${r.verdict}`, `override: ${c.override}`, c.dryRun ? "dry-run" : "proceeding to approvals");
  }

  let simulatedWeight = weightOf(state);
  for (const [i, s] of plan.steps.entries()) {
    const stepName = `${i + 1}/${total}`;
    const action =
      s.kind === "complete" ? `complete experiment ${c.id} (rollout_decision=control)` : `set ${variant} weight to ${s.percent}%`;
    out("");
    out(`Step ${stepName}: ${action}`);
    out(
      c.dryRun && i > 0
        ? `  Now (simulated, dry run): ${describe({ ...state, weights: { ...state.weights, [optionId ?? -1]: simulatedWeight } })}`
        : `  Now: ${describe(state)}`,
    );
    out(`  Rollback: ${rollbackCmd}`);
    const note = plan.path === "ship" && s.kind === "weight" ? ` ${RAMP_NOTE}` : "";

    if (c.dryRun) {
      if (s.kind === "weight") simulatedWeight = s.percent;
      await log(stepName, action, "dry-run", `not called (dry run).${note}`);
      continue;
    }
    if (!prompt.isTTY) {
      out("  Refused: stdin is not a terminal, so nobody can approve this step.");
      await log(stepName, action, "none (stdin is not a TTY)", "refused, nothing called");
      return 1;
    }
    const answer = await prompt.ask(`  Type ${expected} to ${action} on ${c.env}: `);
    if (answer.trim() !== expected || answer !== answer.trim()) {
      out("  Not approved. Stopping.");
      await log(stepName, action, `declined (typed ${JSON.stringify(answer.slice(0, 20))})`, "stopped, nothing called");
      return 1;
    }

    if (s.kind === "complete") {
      const saved = await api.saveSnapshot();
      if (saved) out(`  Saved ${saved} (completion removes the planned split).`);
      await api.complete();
      await log(stepName, action, "human typed yes", `completed.${saved ? ` Snapshot saved to ${saved}.` : ""}`);
      out("  Done.");
      continue;
    }

    await api.setWeight(s.percent, `doctor rollout: experiment ${c.id}, ${variant} ${s.percent}%`);
    state = await api.flagState();
    const live = weightOf(state);
    if (live !== s.percent) {
      out(`  Verify failed: Flagsmith reports ${variant} at ${live}%, expected ${s.percent}%. Stopping.`);
      await log(stepName, action, "human typed yes", `verify failed: live weight ${live}%, expected ${s.percent}%.${note}`);
      return 1;
    }
    out(`  Done. ${describe(state)}`);
    await log(stepName, action, "human typed yes", `published; verified ${variant} at ${live}%.${note}`);
  }
  return 0;
}
