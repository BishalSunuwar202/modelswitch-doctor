// `doctor replay <snapshot.json>`: the whole report from a saved snapshot, fully offline. Nothing here
// reaches Flagsmith or Claude or reads an API key, so anyone can run the Doctor on the saved data.
// It also prints what `rollout` would do (read-only) and where a saved explanation is, if there is one.
import { existsSync, statSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { formatReport, labelled } from "./format.js";
import { stamp } from "./integrity.js";
import { planRollout } from "./rollout.js";
import { buildReport, type Report, type Snapshot } from "./verdict.js";

export const MAX_SNAPSHOT_BYTES = 10 * 1024 * 1024;

export class ReplayError extends Error {
  override name = "ReplayError";
}

// ---- reading and checking the file ----

class ShapeError extends Error {}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function check(ok: boolean, field: string, what: string): void {
  if (!ok) throw new ShapeError(`${field} must be ${what}`);
}
function object(v: unknown, field: string): Record<string, unknown> {
  check(isObject(v), field, "an object");
  return v as Record<string, unknown>;
}
function array(v: unknown, field: string): unknown[] {
  check(Array.isArray(v), field, "an array");
  return v as unknown[];
}
const num = (v: unknown, field: string) => check(typeof v === "number" && Number.isFinite(v), field, "a number");
const str = (v: unknown, field: string) => check(typeof v === "string", field, "a string");
const optStr = (v: unknown, field: string) => check(v === undefined || v === null || typeof v === "string", field, "a string or null");

function checkPoints(v: unknown, field: string): void {
  if (v === undefined || v === null) return;
  const points = object(v, field).points;
  if (points === undefined) return;
  for (const [i, p] of array(points, `${field}.points`).entries()) {
    const ids = object(object(p, `${field}.points[${i}]`).new_identities ?? {}, `${field}.points[${i}].new_identities`);
    for (const [k, n] of Object.entries(ids)) num(n, `${field}.points[${i}].new_identities.${k}`);
  }
}

// Checks every field buildReport reads, so a wrong file fails here with the field's name
// instead of deep inside the rules.
export function validateSnapshot(value: unknown): Snapshot {
  const s = object(value, "snapshot");
  optStr(s.env, "env");
  optStr(s.takenAt, "takenAt");

  const e = object(s.experiment, "experiment");
  num(e.id, "experiment.id");
  str(e.name, "experiment.name");
  str(e.status, "experiment.status");
  optStr(e.hypothesis, "experiment.hypothesis");
  optStr(e.rollout_decision, "experiment.rollout_decision");
  const f = object(e.feature, "experiment.feature");
  num(f.id, "experiment.feature.id");
  str(f.name, "experiment.feature.name");
  for (const [i, o] of array(f.multivariate_options, "experiment.feature.multivariate_options").entries()) {
    const field = `experiment.feature.multivariate_options[${i}]`;
    const opt = object(o, field);
    num(opt.id, `${field}.id`);
    str(opt.key, `${field}.key`);
  }
  for (const [i, m] of array(e.metrics, "experiment.metrics").entries()) {
    const field = `experiment.metrics[${i}]`;
    const metric = object(m, field);
    num(metric.metric, `${field}.metric`);
    for (const k of ["metric_name", "aggregation", "expected_direction"]) str(metric[k], `${field}.${k}`);
  }
  if (e.experiment_rollout !== null && e.experiment_rollout !== undefined) {
    const rollout = object(e.experiment_rollout, "experiment.experiment_rollout");
    const field = "experiment.experiment_rollout.multivariate_feature_state_values";
    for (const [i, v] of array(rollout.multivariate_feature_state_values, field).entries()) {
      const value = object(v, `${field}[${i}]`);
      num(value.multivariate_feature_option, `${field}[${i}].multivariate_feature_option`);
      num(value.percentage_allocation, `${field}[${i}].percentage_allocation`);
    }
  }

  if (s.exposures !== undefined) {
    const outer = object(s.exposures, "exposures");
    if (outer.exposures !== undefined && outer.exposures !== null) {
      const inner = object(outer.exposures, "exposures.exposures");
      optStr(inner.as_of, "exposures.exposures.as_of");
      if (inner.payload !== undefined && inner.payload !== null) {
        checkPoints(object(inner.payload, "exposures.exposures.payload").timeseries, "exposures.exposures.payload.timeseries");
      }
    }
  }

  const results = object(object(s.results, "results").results, "results.results");
  optStr(results.as_of, "results.results.as_of");
  const payload = object(results.payload, "results.results.payload");
  check(payload.srm_p_value === undefined || payload.srm_p_value === null || typeof payload.srm_p_value === "number",
    "results.results.payload.srm_p_value", "a number or null");
  checkPoints(payload.exposures_timeseries, "results.results.payload.exposures_timeseries");
  for (const [i, m] of array(payload.metrics, "results.results.payload.metrics").entries()) {
    const field = `results.results.payload.metrics[${i}]`;
    const metric = object(m, field);
    num(metric.metric_id, `${field}.metric_id`);
    for (const [key, v] of Object.entries(object(metric.variants, `${field}.variants`))) {
      const stats = object(v, `${field}.variants.${key}`);
      num(stats.n, `${field}.variants.${key}.n`);
      num(stats.sum, `${field}.variants.${key}.sum`);
    }
    if (metric.inference !== undefined && metric.inference !== null) object(metric.inference, `${field}.inference`);
  }
  return value as Snapshot;
}

export async function readSnapshotFile(path: string): Promise<Snapshot> {
  let info;
  try {
    info = await stat(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    throw new ReplayError(code === "ENOENT" ? `${path}: no such file.` : `${path}: can't read it (${code ?? "unknown error"}).`);
  }
  if (!info.isFile()) throw new ReplayError(`${path}: not a regular file.`);
  if (info.size > MAX_SNAPSHOT_BYTES) {
    throw new ReplayError(`${path}: larger than 10 MB (${(info.size / 1024 / 1024).toFixed(1)} MB); a snapshot is a few KB.`);
  }
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, "utf8"));
  } catch (err) {
    throw new ReplayError(`${path}: not valid JSON (${(err as Error).message}).`);
  }
  try {
    return validateSnapshot(value);
  } catch (err) {
    if (err instanceof ShapeError) throw new ReplayError(`${path}: not a Doctor snapshot: ${err.message}.`);
    throw err;
  }
}

// ---- what to print ----

// Relative to the working directory when the file is inside it, absolute otherwise.
const shown = (path: string) => {
  const rel = relative(process.cwd(), resolve(path));
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : resolve(path);
};

// data/snapshots/<name>.json → data/explain/<name>.txt, if that file exists.
export function explainPathFor(snapshotPath: string): string | null {
  const candidate = join(dirname(resolve(snapshotPath)), "..", "explain", `${basename(snapshotPath, ".json")}.txt`);
  return existsSync(candidate) && statSync(candidate).isFile() ? shown(candidate) : null;
}

const ENV_FLAG: Record<string, string> = { production: " --env prod", development: " --env dev" };

// The rollout dry-run plan from the snapshot's state. Rollout itself reads the live flag, so this
// says what it assumes and how old that state is.
export function rolloutSummary(r: Report, s: Snapshot): { kind: "refuse" | "noop" | "steps"; lines: string[] } {
  const id = r.experiment.id;
  const variant = r.arms.variants[0] ?? "variant";
  const head = `read-only, from snapshot state taken ${stamp(s.takenAt) ?? "at an unknown time"}; assumes ${variant} weight 0%`;
  const freshness = `snapshot status was ${r.experiment.status}; live state may differ: npm run doctor -- check ${id}${ENV_FLAG[s.env ?? ""] ?? ""}`;
  const plan = planRollout(
    { report: r, env: "simulation", id, dryRun: true, override: null, rollback: false },
    0,
  );
  let what: string;
  if (plan.kind === "refuse") {
    what =
      r.verdict === "BROKEN" || r.verdict === "NEED_MORE_DATA"
        ? `refused: verdict is ${r.verdict}, and --override can't unlock it`
        : `refused: ${plan.reason}`;
  } else if (plan.kind === "noop") {
    what = `nothing to do: ${plan.reason[0]!.toLowerCase()}${plan.reason.slice(1).replace(/\.$/, "")}`;
  } else {
    const complete = plan.steps.some((st) => st.kind === "complete");
    const ramp = plan.steps.flatMap((st) => (st.kind === "weight" ? [st.percent] : []));
    const rampText = ramp.length ? `ramp ${variant} ${ramp.join(" → ")}` : "";
    what = complete
      ? `would complete experiment ${id} as control${rampText ? `, then ${rampText}` : ""}`
      : `would ${rampText}`;
  }
  return { kind: plan.kind, lines: [head, what, freshness] };
}
export const replayRollout = (r: Report, s: Snapshot) => rolloutSummary(r, s).lines;

const opts = (marginPoints?: number) => (marginPoints === undefined ? {} : { marginPoints });

export function formatReplay(file: string, s: Snapshot, marginPoints?: number): string {
  const r = buildReport(s, undefined, opts(marginPoints));
  const explanation = explainPathFor(file);
  return [
    ...labelled("Replay", [`${shown(file)} (offline: no keys, no network)`]),
    formatReport(r),
    ...labelled("Rollout", replayRollout(r, s)),
    ...labelled("Explained", [explanation ?? "none saved next to this snapshot"]),
  ].join("\n");
}

export function replayJson(file: string, s: Snapshot, marginPoints?: number) {
  const report = buildReport(s, undefined, opts(marginPoints));
  return { file: shown(file), report, rollout: rolloutSummary(report, s), explanation: explainPathFor(file) };
}
