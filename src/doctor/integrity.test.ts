import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport, type Report, type Snapshot } from "./verdict.js";
import { load, shipSnapshot, synthetic } from "./fixtures.js";

const NAMES = ["experiment found", "exposures received", "variant names", "traffic split", "metrics complete"];
const item = (r: Report, name: string) => {
  const found = r.integrity.find((i) => i.name === name);
  assert.ok(found, `missing integrity item ${name}`);
  return found;
};

test("integrity: five named checks, in order, each with a detail", () => {
  const r = buildReport(load(1412));
  assert.deepEqual(r.integrity.map((i) => i.name), NAMES);
  for (const i of r.integrity) assert.ok(i.detail.length > 0, i.name);
});

test("integrity: 1412 passes every check, and the SRM p-value is the traffic-split detail", () => {
  const r = buildReport(load(1412));
  assert.deepEqual(r.integrity.map((i) => i.status), ["pass", "pass", "pass", "pass", "pass"]);
  assert.match(item(r, "experiment found").detail, /running/);
  assert.match(item(r, "exposures received").detail, /control 184, haiku 216/);
  assert.match(item(r, "variant names").detail, /control and haiku/);
  assert.match(item(r, "traffic split").detail, /planned 50\/50.*p = 0\.110/);
});

test("integrity: 1434 fails on variant names, skips the split, warns on metrics", () => {
  const r = buildReport(load(1434));
  assert.equal(item(r, "experiment found").status, "pass");
  assert.equal(item(r, "exposures received").status, "pass");
  const names = item(r, "variant names");
  assert.equal(names.status, "fail");
  assert.match(names.detail, /"opus": 196 exposures \(57\.8%\)/);
  assert.match(names.detail, /control and haiku/);
  const split = item(r, "traffic split");
  assert.equal(split.status, "skip");
  assert.match(split.detail, /unknown keys/);
  const metrics = item(r, "metrics complete");
  assert.equal(metrics.status, "warn");
  assert.match(metrics.detail, /inference is null/);
});

test("integrity: SRM failure fails the traffic split with the p-value", () => {
  const r = buildReport(synthetic({ exposures: { control: 150, haiku: 250 } }));
  const split = item(r, "traffic split");
  assert.equal(split.status, "fail");
  assert.match(split.detail, /p = \d\.\de-\d+ < 0\.001/);
});

test("integrity: traffic in an arm planned at 0% fails the traffic split", () => {
  const s = load(1412) as any;
  s.experiment.experiment_rollout.multivariate_feature_state_values[0].percentage_allocation = 0;
  const split = item(buildReport(s), "traffic split");
  assert.equal(split.status, "fail");
  assert.match(split.detail, /haiku got exposures but was planned at 0%/);
});

test("integrity: a planned split from a saved snapshot says so", () => {
  const live = load(1412) as any;
  live.experiment.status = "completed";
  live.experiment.experiment_rollout = null;
  const split = item(buildReport(live, load(1412)), "traffic split");
  assert.equal(split.status, "pass");
  assert.match(split.detail, /from snapshot taken 2026-11-27T13:25:48/);
});

test("integrity: no planned split skips the traffic split with the reason", () => {
  const live = load(1412) as any;
  live.experiment.experiment_rollout = null;
  const split = item(buildReport(live), "traffic split");
  assert.equal(split.status, "skip");
  assert.match(split.detail, /no planned split/);
});

test("integrity: an arm with no exposures is a warning, not a failure", () => {
  const r = buildReport(synthetic({ exposures: { control: 80, haiku: 0 } }) as Snapshot);
  const exp = item(r, "exposures received");
  assert.equal(exp.status, "warn");
  assert.match(exp.detail, /haiku/);
});

test("integrity: a metric missing for an arm is a warning that names it", () => {
  const s = load(1412) as any;
  delete s.results.results.payload.metrics[1].variants.haiku;
  const metrics = item(buildReport(s), "metrics complete");
  assert.equal(metrics.status, "warn");
  assert.match(metrics.detail, /Cost per generation.*haiku/);
});

test("integrity: variant names come from the data", () => {
  const s = synthetic({ exposures: { control: 4000, sonnet: 4000 } }) as any;
  s.experiment.feature.multivariate_options[0].key = "sonnet";
  const r = buildReport(s);
  assert.match(item(r, "variant names").detail, /control and sonnet/);
  assert.doesNotMatch(JSON.stringify(r.integrity), /haiku/);
});

test("integrity: a check fails if and only if the verdict is BROKEN", () => {
  const zeroPlan = load(1412) as any;
  zeroPlan.experiment.experiment_rollout.multivariate_feature_state_values[0].percentage_allocation = 0;
  const noPrimary = load(1412) as any;
  noPrimary.results.results.payload.metrics = noPrimary.results.results.payload.metrics.slice(1);
  const cases: Snapshot[] = [
    load(1412),
    load(1434),
    zeroPlan,
    noPrimary,
    shipSnapshot(),
    synthetic({ exposures: { control: 150, haiku: 250 } }),
    synthetic({ exposures: { control: 30, haiku: 40 } }),
    synthetic({ exposures: { control: 80, haiku: 0 } }),
  ];
  for (const s of cases) {
    const r = buildReport(s);
    const failed = r.integrity.some((i) => i.status === "fail");
    assert.equal(failed, r.verdict === "BROKEN", `${r.verdict} (rule ${r.rule}) with ${JSON.stringify(r.integrity)}`);
  }
});
