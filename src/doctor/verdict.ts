// The Experiment Doctor's rules. Pure: a snapshot of {experiment, exposures, results} (the same shape
// `npm run check:experiment` prints) goes in, a report with every number and one verdict comes out.
// First rule that fires wins:
//   0 BROKEN          exposures or metrics logged under a key that isn't control or an option key
//   1 BROKEN          sample-ratio mismatch against the planned split (chi-square, p < SRM_ALPHA)
//   2 NEED_MORE_DATA  an arm below MIN_EXPOSURES exposures or MIN_CONVERSIONS primary conversions
//   3 SHIP_VARIANT    primary-metric diff CI lower bound above the margin, and the variant is cheaper
//   4 KEEP_CONTROL    otherwise
import { integrityChecks, type IntegrityItem } from "./integrity.js";
import { chiSquareGof, diffOfProportionsCi } from "./stats.js";

// Default non-inferiority margin on the primary metric, in percentage points (`--margin` changes it).
export const MARGIN_POINTS = -3;
export const SRM_ALPHA = 0.001;
export const MIN_EXPOSURES = 50;
export const MIN_CONVERSIONS = 5;
const CONTROL_KEY = "control";

export type Verdict = "BROKEN" | "NEED_MORE_DATA" | "SHIP_VARIANT" | "KEEP_CONTROL";

// Only the fields the Doctor reads. Live API output carries more.
interface VariantStats {
  n: number;
  sum: number;
  sum_squares: number;
}
interface Point {
  new_identities: Record<string, number>;
}
interface Metric {
  metric_id: number;
  variants: Record<string, VariantStats>;
  inference?: Record<string, unknown> | null;
}
export interface Snapshot {
  env?: string;
  takenAt?: string;
  experiment: {
    id: number;
    name: string;
    hypothesis?: string;
    status: string;
    rollout_decision?: string | null;
    feature: { id: number; name: string; multivariate_options: { id: number; key: string }[] };
    metrics: { metric: number; metric_name: string; aggregation: string; expected_direction: string }[];
    // Flagsmith removes the rollout when an experiment completes, so this is null afterwards.
    experiment_rollout: {
      multivariate_feature_state_values: { multivariate_feature_option: number; percentage_allocation: number }[];
    } | null;
  };
  exposures?: { exposures?: { as_of?: string | null; payload?: { timeseries?: { points?: Point[] } } } };
  results: {
    results: {
      as_of?: string | null;
      payload: { metrics: Metric[]; srm_p_value: number | null; exposures_timeseries?: { points?: Point[] } };
    };
  };
}

export interface ArmRate {
  n: number;
  conversions: number;
  rate: number;
}
export interface Report {
  experiment: { id: number; name: string; hypothesis: string | null; status: string; rolloutDecision: string | null; env: string | null };
  feature: { id: number; name: string; options: { id: number; key: string }[] };
  asOf: { exposures: string | null; results: string | null };
  arms: { control: string; variants: string[] };
  exposures: { byKey: Record<string, number>; total: number };
  plannedSplit: Record<string, number> | null; // percent per known arm; null once the rollout is removed
  plannedSplitSource: "experiment" | "snapshot" | null;
  plannedSplitTakenAt: string | null; // when the snapshot the split came from was taken
  unknownKeys: { key: string; count: number; share: number }[];
  flagsmithInferenceNull: boolean;
  srm: { statistic: number; df: number; pValue: number; flagsmithPValue: number | null; threshold: number } | null;
  srmSkipped: string | null; // why the SRM test didn't run
  primary: {
    metricId: number;
    name: string;
    byArm: Record<string, ArmRate>;
    diffPoints: number;
    ciLowPoints: number;
    ciHighPoints: number;
    marginPoints: number;
  } | null;
  cost: {
    metricId: number;
    name: string;
    meanByArm: Record<string, number>;
    changePct: number;
    variantLower: boolean;
  } | null;
  needs: { exposures: Record<string, number>; conversions: Record<string, number> };
  integrity: IntegrityItem[]; // the checklist `check` prints first; a fail appears only when BROKEN
  verdict: Verdict;
  rule: 0 | 1 | 2 | 3 | 4;
  reason: string;
}

const pct = (x: number, digits = 1) => `${(x * 100).toFixed(digits)}%`;

// Signed with a real minus sign, so "−7.6" and "+2.2" line up and read well.
export function signed(x: number, digits = 1): string {
  const s = Math.abs(x).toFixed(digits);
  return Number(s) === 0 ? s : `${x < 0 ? "−" : "+"}${s}`;
}

// The margin as written: −3 prints as "−3", −1.5 as "−1.5" (--margin allows one decimal).
export const marginText = (m: number) => signed(m, Number.isInteger(m) ? 0 : 1);

function sumPoints(points: Point[] | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of points ?? []) {
    for (const [key, n] of Object.entries(p.new_identities ?? {})) out[key] = (out[key] ?? 0) + n;
  }
  return out;
}

// `saved` is an earlier snapshot of the same experiment (data/snapshots/), used only for the planned
// split when Flagsmith has already removed the rollout from the live detail.
// `marginPoints` is negative: the CI lower bound of variant − control must stay above it.
export function buildReport(s: Snapshot, saved?: Snapshot, { marginPoints = MARGIN_POINTS }: { marginPoints?: number } = {}): Report {
  if (!(marginPoints < 0)) throw new RangeError(`marginPoints must be negative (got ${marginPoints})`);
  const exp = s.experiment;
  const payload = s.results.results.payload;
  const options = exp.feature.multivariate_options.map((o) => ({ id: o.id, key: o.key }));
  const variants = options.map((o) => o.key);
  const known = new Set([CONTROL_KEY, ...variants]);

  // Planned split: each option's allocation, control gets the rest. Unknown after completion
  // unless a saved snapshot of this experiment still has it.
  let rollout = exp.experiment_rollout;
  let plannedSplitSource: Report["plannedSplitSource"] = rollout ? "experiment" : null;
  let plannedSplitTakenAt: string | null = null;
  let snapshotIgnored: string | null = null;
  if (!rollout && saved) {
    if (saved.experiment.id !== exp.id) snapshotIgnored = `saved snapshot is for experiment ${saved.experiment.id}`;
    else if (saved.experiment.feature.id !== exp.feature.id) snapshotIgnored = `saved snapshot is for feature ${saved.experiment.feature.id}`;
    else if (!saved.experiment.experiment_rollout) snapshotIgnored = "saved snapshot has no rollout either";
    else {
      rollout = saved.experiment.experiment_rollout;
      plannedSplitSource = "snapshot";
      plannedSplitTakenAt = saved.takenAt ?? null;
    }
  }
  let plannedSplit: Record<string, number> | null = null;
  if (rollout) {
    const split: Record<string, number> = { [CONTROL_KEY]: 100 };
    for (const o of options) {
      const alloc = rollout.multivariate_feature_state_values.find((v) => v.multivariate_feature_option === o.id);
      split[o.key] = alloc?.percentage_allocation ?? 0;
      split[CONTROL_KEY]! -= split[o.key]!;
    }
    plannedSplit = split;
  }

  const exposurePoints = s.exposures?.exposures?.payload?.timeseries?.points;
  const byKey = sumPoints(exposurePoints?.length ? exposurePoints : payload.exposures_timeseries?.points);
  for (const arm of known) byKey[arm] ??= 0;
  const total = Object.values(byKey).reduce((a, b) => a + b, 0);

  // Rule 0 inputs: every key seen in exposures or any metric's variants.
  const seen = new Set(Object.keys(byKey));
  for (const m of payload.metrics) for (const k of Object.keys(m.variants ?? {})) seen.add(k);
  const unknownKeys = [...seen]
    .filter((k) => !known.has(k))
    .map((key) => ({ key, count: byKey[key] ?? 0, share: total > 0 ? (byKey[key] ?? 0) / total : 0 }));
  const flagsmithInferenceNull = payload.metrics.every(
    (m) => !m.inference || Object.values(m.inference).every((v) => v == null),
  );

  // SRM over the known arms. Arms planned at 0% are left out of the test unless traffic reached them.
  const knownArms = [CONTROL_KEY, ...variants];
  const plan = plannedSplit ?? {};
  const zeroPlanHit = plannedSplit ? knownArms.filter((a) => plan[a]! <= 0 && byKey[a]! > 0) : [];
  const tested = plannedSplit ? knownArms.filter((a) => plan[a]! > 0) : [];
  // With unknown keys the known-arm counts are missing traffic, so a chi-square on them would only
  // restate the logging bug as a fake sample-ratio result.
  const gof =
    unknownKeys.length === 0 && tested.length >= 2
      ? chiSquareGof(
          tested.map((a) => byKey[a]!),
          tested.map((a) => plan[a]!),
        )
      : null;
  const srm = gof
    ? { statistic: gof.statistic, df: gof.df, pValue: gof.pValue, flagsmithPValue: payload.srm_p_value ?? null, threshold: SRM_ALPHA }
    : null;
  let srmSkipped: string | null = null;
  if (unknownKeys.length > 0) {
    srmSkipped = "unknown variant keys: the known arms are missing part of the traffic";
  } else if (!plannedSplit) {
    srmSkipped =
      "planned split unknown: Flagsmith removes the rollout when an experiment completes" +
      (snapshotIgnored ? `, and the ${snapshotIgnored}` : "");
  }
  else if (!gof) srmSkipped = "fewer than two arms planned above 0%";

  // Metrics: primary is the one that must not drop; cost is the mean metric.
  const primaryDef = exp.metrics.find((m) => m.expected_direction === "not_decrease" || m.expected_direction === "increase");
  const costDef = exp.metrics.find((m) => m.aggregation === "mean");
  const primaryRes = primaryDef && payload.metrics.find((m) => m.metric_id === primaryDef.metric);
  const costRes = costDef && payload.metrics.find((m) => m.metric_id === costDef.metric);
  const variant = variants.length === 1 ? variants[0]! : null;

  let primary: Report["primary"] = null;
  // Metrics aren't judged while part of the traffic sits under unknown keys (rule 0 fires anyway).
  const judgeable = unknownKeys.length === 0;
  if (judgeable && primaryDef && primaryRes) {
    const byArm: Record<string, ArmRate> = {};
    for (const a of knownArms) {
      const v = primaryRes.variants[a];
      const n = v?.n ?? 0;
      const conversions = v?.sum ?? 0;
      byArm[a] = { n, conversions, rate: n > 0 ? conversions / n : 0 };
    }
    const c = byArm[CONTROL_KEY]!;
    const v = variant ? byArm[variant]! : null;
    if (v && c.n > 0 && v.n > 0) {
      const ci = diffOfProportionsCi({ n: c.n, successes: c.conversions }, { n: v.n, successes: v.conversions });
      primary = {
        metricId: primaryDef.metric,
        name: primaryDef.metric_name,
        byArm,
        diffPoints: ci.diff * 100,
        ciLowPoints: ci.ciLow * 100,
        ciHighPoints: ci.ciHigh * 100,
        marginPoints,
      };
    }
  }

  let cost: Report["cost"] = null;
  if (judgeable && costDef && costRes && variant) {
    const meanByArm: Record<string, number> = {};
    for (const a of knownArms) {
      const v = costRes.variants[a];
      if (v && v.n > 0) meanByArm[a] = v.sum / v.n;
    }
    const mc = meanByArm[CONTROL_KEY];
    const mv = meanByArm[variant];
    if (mc !== undefined && mv !== undefined && mc > 0) {
      cost = { metricId: costDef.metric, name: costDef.metric_name, meanByArm, changePct: (mv / mc - 1) * 100, variantLower: mv < mc };
    }
  }

  const needs = { exposures: {} as Record<string, number>, conversions: {} as Record<string, number> };
  for (const a of judgeable ? knownArms : []) {
    needs.exposures[a] = Math.max(0, MIN_EXPOSURES - byKey[a]!);
    const conv = primaryRes?.variants[a]?.sum ?? 0;
    needs.conversions[a] = Math.max(0, MIN_CONVERSIONS - conv);
  }

  const base = {
    experiment: {
      id: exp.id,
      name: exp.name,
      hypothesis: exp.hypothesis ?? null,
      status: exp.status,
      rolloutDecision: exp.rollout_decision ?? null,
      env: s.env ?? null,
    },
    feature: { id: exp.feature.id, name: exp.feature.name, options },
    asOf: { exposures: s.exposures?.exposures?.as_of ?? null, results: s.results.results.as_of ?? null },
    arms: { control: CONTROL_KEY, variants },
    exposures: { byKey, total },
    plannedSplit,
    plannedSplitSource,
    plannedSplitTakenAt,
    unknownKeys,
    flagsmithInferenceNull,
    srm,
    srmSkipped,
    primary,
    cost,
    needs,
  };
  // Every configured metric should have results with samples in every known arm.
  const missingMetrics: string[] = [];
  for (const def of exp.metrics) {
    const res = payload.metrics.find((m) => m.metric_id === def.metric);
    if (!res) {
      missingMetrics.push(`${def.metric_name} (no results)`);
      continue;
    }
    const without = knownArms.filter((a) => !((res.variants?.[a]?.n ?? 0) > 0));
    if (without.length > 0) missingMetrics.push(`${def.metric_name} for ${without.join(", ")}`);
  }
  const integrity = integrityChecks(base, { zeroPlanHit, missingMetrics, metricNames: exp.metrics.map((m) => m.metric_name) });
  const decide = (verdict: Verdict, rule: Report["rule"], reason: string): Report => ({ ...base, integrity, verdict, rule, reason });

  if (unknownKeys.length > 0) {
    const list = unknownKeys.map((u) => `"${u.key}" (${u.count} exposures, ${pct(u.share)})`).join(", ");
    return decide(
      "BROKEN",
      0,
      `Data logged under unknown variant key ${list}; only "control" and ${variants.map((v) => `"${v}"`).join(", ")} are valid.` +
        (flagsmithInferenceNull ? " Flagsmith's own inference is null for every metric." : "") +
        " Fix the exposure logging and rerun the experiment.",
    );
  }
  if (zeroPlanHit.length > 0) {
    return decide("BROKEN", 1, `Sample-ratio mismatch: ${zeroPlanHit.join(", ")} got exposures but was planned at 0%.`);
  }
  if (srm && srm.pValue < SRM_ALPHA) {
    const planText = tested.map((a) => plan[a]).join("/");
    return decide(
      "BROKEN",
      1,
      `Sample-ratio mismatch: χ² p = ${srm.pValue.toExponential(1)} < ${SRM_ALPHA} against the planned ${planText} split. Assignment or exposure logging is broken, so the metrics can't be trusted.`,
    );
  }
  const short = knownArms
    .map((a) => {
      const parts = [];
      if (needs.exposures[a]! > 0) parts.push(`${needs.exposures[a]} more exposures`);
      if (needs.conversions[a]! > 0) parts.push(`${needs.conversions[a]} more conversions`);
      return parts.length ? `${a} needs ${parts.join(" and ")}` : null;
    })
    .filter((x) => x !== null);
  if (!primaryRes) return decide("NEED_MORE_DATA", 2, `No results yet for the primary metric${primaryDef ? ` (${primaryDef.metric_name})` : ""}.`);
  if (short.length > 0) return decide("NEED_MORE_DATA", 2, `Not enough data: ${short.join("; ")}.`);
  if (!variant) return decide("KEEP_CONTROL", 4, "More than one variant: the Doctor only judges one variant against control.");
  if (!primary) return decide("NEED_MORE_DATA", 2, "The primary metric has no samples in one arm.");

  const quality = primary.ciLowPoints > marginPoints;
  const metric = primary.name.toLowerCase();
  const limit = `${marginText(-marginPoints).replace("+", "")} point${marginPoints === -1 ? "" : "s"}`;
  const cheaper = cost?.variantLower === true;
  if (quality && cheaper) {
    return decide(
      "SHIP_VARIANT",
      3,
      `${variant} keeps the ${metric} within ${limit} of control (95% CI lower bound ${signed(primary.ciLowPoints)} > ${marginText(marginPoints)}) and costs ${Math.abs(cost!.changePct).toFixed(1)}% less.`,
    );
  }
  const why: string[] = [];
  if (!quality) {
    // A failed non-inferiority test means "not shown to be within the margin", not "worse".
    why.push(
      `could not show ${variant} is within ${limit} of control on ${metric} (95% CI lower bound ${signed(primary.ciLowPoints)} is below ${marginText(marginPoints)})`,
    );
  }
  if (!cost) why.push("there is no cost result to show it's cheaper");
  else if (!cheaper) why.push(`${variant} isn't cheaper (${signed(cost.changePct)}% cost)`);
  const because = why.join(", and ");
  return decide("KEEP_CONTROL", 4, `${because[0]!.toUpperCase()}${because.slice(1)}.`);
}
