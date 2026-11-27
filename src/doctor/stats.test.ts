import { test } from "node:test";
import assert from "node:assert/strict";
import { chiSquareGof, chiSquarePValue, diffOfProportionsCi, Z_95 } from "./stats.js";

const close = (actual: number, expected: number, tol: number, label = "") =>
  assert.ok(Math.abs(actual - expected) <= tol, `${label} expected ${expected} ± ${tol}, got ${actual}`);

test("chi-square p-value matches known table values", () => {
  // Reference values from standard chi-square tables / R's pchisq(lower.tail = FALSE).
  close(chiSquarePValue(3.841459, 1), 0.05, 1e-6, "df1 0.05");
  close(chiSquarePValue(6.634897, 1), 0.01, 1e-6, "df1 0.01");
  close(chiSquarePValue(10.82757, 1), 0.001, 1e-7, "df1 0.001");
  close(chiSquarePValue(5.991465, 2), 0.05, 1e-6, "df2 0.05");
  close(chiSquarePValue(7.814728, 3), 0.05, 1e-6, "df3 0.05");
  close(chiSquarePValue(25, 1), 5.733031e-7, 1e-12, "df1 x=25");
  assert.equal(chiSquarePValue(0, 1), 1);
});

test("chi-square GOF: 1412 exposures against a 50/50 plan are not a mismatch", () => {
  const r = chiSquareGof([184, 216], [50, 50]);
  close(r.statistic, 2.56, 1e-9, "X2");
  assert.equal(r.df, 1);
  close(r.pValue, 0.10959858, 1e-6, "p");
});

test("chi-square GOF: 150 vs 250 against 50/50 is a mismatch", () => {
  const r = chiSquareGof([150, 250], [50, 50]);
  close(r.statistic, 25, 1e-9, "X2");
  assert.ok(r.pValue < 0.001, `p=${r.pValue}`);
});

test("chi-square GOF: uses the planned weights, not an even split", () => {
  // 900/100 is exactly what a 90/10 plan expects.
  const r = chiSquareGof([900, 100], [90, 10]);
  close(r.statistic, 0, 1e-12, "X2");
  assert.equal(r.pValue, 1);
  assert.ok(chiSquareGof([900, 100], [50, 50]).pValue < 1e-10);
});

test("chi-square GOF: rejects mismatched lengths and zero weights", () => {
  assert.throws(() => chiSquareGof([1, 2], [100]));
  assert.throws(() => chiSquareGof([1, 2], [100, 0]));
  assert.throws(() => chiSquareGof([1], [100]));
});

test("difference of proportions: 1412 copy rate, variant minus control", () => {
  const r = diffOfProportionsCi({ n: 184, successes: 106 }, { n: 216, successes: 108 });
  close(r.control, 106 / 184, 1e-12);
  close(r.variant, 0.5, 1e-12);
  close(r.diff, -0.0760870, 1e-6, "diff");
  close(r.se, 0.0498458, 1e-6, "se");
  close(r.ciLow, -0.1737826, 1e-5, "low");
  close(r.ciHigh, 0.0216087, 1e-5, "high");
});

test("difference of proportions: equal rates give a symmetric interval around 0", () => {
  const r = diffOfProportionsCi({ n: 2000, successes: 1200 }, { n: 2000, successes: 1200 });
  assert.equal(r.diff, 0);
  close(r.ciLow, -r.ciHigh, 1e-15);
  close(r.ciHigh, Z_95 * Math.sqrt((2 * 0.24) / 2000), 1e-12);
});

test("difference of proportions: rejects empty arms and impossible counts", () => {
  assert.throws(() => diffOfProportionsCi({ n: 0, successes: 0 }, { n: 10, successes: 1 }));
  assert.throws(() => diffOfProportionsCi({ n: 10, successes: 11 }, { n: 10, successes: 1 }));
  assert.throws(() => diffOfProportionsCi({ n: 10, successes: -1 }, { n: 10, successes: 1 }));
});
