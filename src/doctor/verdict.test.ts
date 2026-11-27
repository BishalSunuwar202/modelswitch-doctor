import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildReport, MARGIN_POINTS, SRM_ALPHA, type Snapshot } from "./verdict.js";

const load = (id: number): Snapshot =>
  JSON.parse(readFileSync(new URL(`../../data/snapshots/simulation-experiment-${id}.json`, import.meta.url), "utf8"));

const close = (actual: number | null | undefined, expected: number, tol: number, label = "") =>
  assert.ok(actual != null && Math.abs(actual - expected) <= tol, `${label} expected ${expected} ± ${tol}, got ${actual}`);

interface Arms {
  exposures: Record<string, number>;
  copies?: Record<string, number>;
  costMean?: Record<string, number>;
}

// A copy of the 1412 snapshot with every count replaced, so each rule can be driven on its own.
function synthetic({ exposures, copies, costMean }: Arms): Snapshot {
  const s = load(1412) as any;
  const points = [{ bucket: "2026-11-27T13:00:00+00:00", new_identities: { ...exposures } }];
  s.exposures.exposures.payload.timeseries.points = points;
  s.results.results.payload.exposures_timeseries.points = points;
  const [copy, cost] = s.results.results.payload.metrics;
  copy.variants = {};
  cost.variants = {};
  for (const [key, n] of Object.entries(exposures)) {
    const c = copies?.[key] ?? Math.round(n * 0.6);
    copy.variants[key] = { n, sum: c, sum_squares: c };
    const m = costMean?.[key] ?? (key === "control" ? 0.019 : 0.0005);
    cost.variants[key] = { n, sum: m * n, sum_squares: m * m * n };
  }
  return s as Snapshot;
}

test("thresholds are the agreed constants", () => {
  assert.equal(MARGIN_POINTS, -3);
  assert.equal(SRM_ALPHA, 0.001);
});

test("1412: KEEP_CONTROL because the copy-rate CI reaches below −3 points", () => {
  const r = buildReport(load(1412));
  assert.equal(r.verdict, "KEEP_CONTROL");
  assert.equal(r.rule, 4);
  assert.deepEqual(r.arms, { control: "control", variants: ["haiku"] });
  assert.deepEqual(r.exposures.byKey, { control: 184, haiku: 216 });
  assert.deepEqual(r.plannedSplit, { control: 50, haiku: 50 });
  assert.deepEqual(r.unknownKeys, []);
  close(r.srm?.pValue, 0.1096, 1e-4, "srm p");
  assert.equal(r.srm?.flagsmithPValue, null);
  close(r.primary?.diffPoints, -7.6087, 1e-3, "diff");
  close(r.primary?.ciLowPoints, -17.378, 1e-2, "ci low");
  close(r.primary?.ciHighPoints, 2.161, 1e-2, "ci high");
  close(r.cost?.changePct, -97.30, 1e-2, "cost change");
  assert.equal(r.cost?.variantLower, true);
});

test("1434: BROKEN by rule 0, unknown variant key opus", () => {
  const r = buildReport(load(1434));
  assert.equal(r.verdict, "BROKEN");
  assert.equal(r.rule, 0);
  assert.equal(r.unknownKeys.length, 1);
  assert.equal(r.unknownKeys[0]!.key, "opus");
  assert.equal(r.unknownKeys[0]!.count, 196);
  close(r.unknownKeys[0]!.share, 196 / 339, 1e-9, "share");
  assert.equal(r.flagsmithInferenceNull, true);
  assert.match(r.reason, /opus/);
});

test("1434: no SRM is reported over a split broken by unknown keys", () => {
  const r = buildReport(load(1434));
  assert.equal(r.srm, null);
  assert.match(r.srmSkipped ?? "", /unknown variant keys/);
});

test("1434: metrics are not judged when traffic sits under unknown keys", () => {
  const r = buildReport(load(1434));
  assert.equal(r.primary, null);
  assert.equal(r.cost, null);
  assert.deepEqual(r.needs, { exposures: {}, conversions: {} });
});

test("1434: unknown keys are never folded into control", () => {
  const r = buildReport(load(1434));
  assert.equal(r.exposures.byKey.control, 1);
  assert.equal(r.exposures.byKey.opus, 196);
});

test("unknown key found only in metric variants still breaks the run", () => {
  const s = load(1412) as any;
  s.results.results.payload.metrics[0].variants.opus = { n: 3, sum: 1, sum_squares: 1 };
  const r = buildReport(s);
  assert.equal(r.verdict, "BROKEN");
  assert.equal(r.rule, 0);
  assert.equal(r.unknownKeys[0]!.key, "opus");
});

test("synthetic SRM: 150 vs 250 against 50/50 is BROKEN by rule 1", () => {
  const r = buildReport(synthetic({ exposures: { control: 150, haiku: 250 } }));
  assert.equal(r.verdict, "BROKEN");
  assert.equal(r.rule, 1);
  assert.ok(r.srm!.pValue < SRM_ALPHA);
});

test("SRM uses the planned split: 360 vs 40 is fine when haiku is planned at 10%", () => {
  const s = synthetic({ exposures: { control: 360, haiku: 40 }, copies: { control: 216, haiku: 24 } }) as any;
  s.experiment.experiment_rollout.multivariate_feature_state_values[0].percentage_allocation = 10;
  const r = buildReport(s);
  assert.deepEqual(r.plannedSplit, { control: 90, haiku: 10 });
  assert.notEqual(r.rule, 1);
  assert.ok(r.srm!.pValue > 0.5);
});

test("completed experiment (rollout removed): SRM is skipped with a note, not guessed", () => {
  const s = load(1412) as any;
  s.experiment.status = "completed";
  s.experiment.experiment_rollout = null;
  const r = buildReport(s);
  assert.equal(r.plannedSplit, null);
  assert.equal(r.srm, null);
  assert.match(r.srmSkipped ?? "", /planned split/);
  assert.equal(r.verdict, "KEEP_CONTROL");
});

function completed(): Snapshot {
  const s = load(1412) as any;
  s.experiment.status = "completed";
  s.experiment.experiment_rollout = null;
  return s;
}

test("completed experiment + matching saved snapshot: SRM uses the snapshot's split", () => {
  const r = buildReport(completed(), load(1412));
  assert.deepEqual(r.plannedSplit, { control: 50, haiku: 50 });
  assert.equal(r.plannedSplitSource, "snapshot");
  assert.equal(r.plannedSplitTakenAt, "2026-11-27T13:25:48.092Z");
  close(r.srm?.pValue, 0.1096, 1e-4, "srm p");
});

test("live rollout wins over a snapshot", () => {
  const snap = load(1412) as any;
  snap.experiment.experiment_rollout.multivariate_feature_state_values[0].percentage_allocation = 10;
  const r = buildReport(load(1412), snap);
  assert.equal(r.plannedSplitSource, "experiment");
  assert.deepEqual(r.plannedSplit, { control: 50, haiku: 50 });
});

test("snapshot for a different experiment is ignored, with the reason", () => {
  const r = buildReport(completed(), load(1434));
  assert.equal(r.plannedSplit, null);
  assert.equal(r.srm, null);
  assert.match(r.srmSkipped ?? "", /experiment 1434/);
});

test("snapshot for a different feature is ignored", () => {
  const snap = load(1412) as any;
  snap.experiment.feature.id = 1;
  const r = buildReport(completed(), snap);
  assert.equal(r.srm, null);
  assert.match(r.srmSkipped ?? "", /feature/);
});

test("snapshot that also has no rollout is ignored", () => {
  const r = buildReport(completed(), completed());
  assert.equal(r.srm, null);
});

test("completed experiment: unknown keys still break it", () => {
  const s = load(1434) as any;
  s.experiment.experiment_rollout = null;
  assert.equal(buildReport(s).rule, 0);
});

test("Flagsmith's srm_p_value is reported when present", () => {
  const s = load(1412) as any;
  s.results.results.payload.srm_p_value = 0.42;
  assert.equal(buildReport(s).srm?.flagsmithPValue, 0.42);
});

test("exposures in an arm planned at 0% are BROKEN by rule 1", () => {
  const s = load(1412) as any;
  s.experiment.experiment_rollout.multivariate_feature_state_values[0].percentage_allocation = 0;
  const r = buildReport(s);
  assert.equal(r.verdict, "BROKEN");
  assert.equal(r.rule, 1);
});

test("NEED_MORE_DATA below 50 exposures, with how many more", () => {
  const r = buildReport(synthetic({ exposures: { control: 30, haiku: 40 } }));
  assert.equal(r.verdict, "NEED_MORE_DATA");
  assert.equal(r.rule, 2);
  assert.deepEqual(r.needs.exposures, { control: 20, haiku: 10 });
  assert.match(r.reason, /20 more/);
});

test("NEED_MORE_DATA below 5 conversions, with how many more", () => {
  const r = buildReport(synthetic({ exposures: { control: 60, haiku: 60 }, copies: { control: 30, haiku: 3 } }));
  assert.equal(r.verdict, "NEED_MORE_DATA");
  assert.deepEqual(r.needs.conversions, { control: 0, haiku: 2 });
});

test("exactly 50 exposures and 5 conversions per arm is enough data", () => {
  const r = buildReport(synthetic({ exposures: { control: 50, haiku: 50 }, copies: { control: 5, haiku: 5 } }));
  assert.notEqual(r.verdict, "NEED_MORE_DATA");
});

test("NEED_MORE_DATA when the primary metric has no results yet", () => {
  const s = load(1412) as any;
  s.results.results.payload.metrics = s.results.results.payload.metrics.filter((m: any) => m.metric_id !== 1469);
  const r = buildReport(s);
  assert.equal(r.verdict, "NEED_MORE_DATA");
  assert.equal(r.primary, null);
});

test("SHIP_VARIANT when the CI stays above −3 points and the variant is cheaper", () => {
  const r = buildReport(synthetic({ exposures: { control: 4000, haiku: 4000 }, copies: { control: 2400, haiku: 2396 } }));
  assert.equal(r.verdict, "SHIP_VARIANT");
  assert.equal(r.rule, 3);
  assert.ok(r.primary!.ciLowPoints > MARGIN_POINTS);
});

test("KEEP_CONTROL when quality holds but the variant costs more", () => {
  const r = buildReport(
    synthetic({
      exposures: { control: 4000, haiku: 4000 },
      copies: { control: 2400, haiku: 2396 },
      costMean: { control: 0.001, haiku: 0.002 },
    }),
  );
  assert.equal(r.verdict, "KEEP_CONTROL");
  assert.equal(r.cost?.variantLower, false);
});

test("KEEP_CONTROL when the cost metric is missing: no evidence it's cheaper", () => {
  const s = synthetic({ exposures: { control: 4000, haiku: 4000 }, copies: { control: 2400, haiku: 2396 } }) as any;
  s.results.results.payload.metrics = s.results.results.payload.metrics.filter((m: any) => m.metric_id !== 1470);
  const r = buildReport(s);
  assert.notEqual(r.verdict, "SHIP_VARIANT");
});

test("variant keys come from the data, not a hard-coded name", () => {
  const s = synthetic({ exposures: { control: 4000, sonnet: 4000 }, copies: { control: 2400, sonnet: 2396 } }) as any;
  s.experiment.feature.multivariate_options[0].key = "sonnet";
  const r = buildReport(s);
  assert.deepEqual(r.arms.variants, ["sonnet"]);
  assert.equal(r.verdict, "SHIP_VARIANT");
});
