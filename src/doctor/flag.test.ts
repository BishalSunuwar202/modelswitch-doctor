import { test } from "node:test";
import assert from "node:assert/strict";
import { environmentState } from "./flag.js";

// Shape of GET /environments/{key}/featurestates/?feature=307119 on Simulation (2026-11-27).
const row = (over: object) => ({
  id: 1891518,
  feature_state_value: "opus",
  multivariate_feature_state_values: [{ id: 391934, multivariate_feature_option: 38192, percentage_allocation: 0 }],
  identity: null,
  feature_segment: null,
  enabled: true,
  feature: 307119,
  ...over,
});

test("environmentState reads the environment default row", () => {
  assert.deepEqual(environmentState({ count: 1, results: [row({})] }), { enabled: true, value: "opus", weights: { 38192: 0 } });
});

test("environmentState skips identity and segment overrides", () => {
  const listing = {
    results: [
      row({ identity: 5, multivariate_feature_state_values: [{ multivariate_feature_option: 38192, percentage_allocation: 100 }] }),
      row({ feature_segment: 9, enabled: false }),
      row({ multivariate_feature_state_values: [{ multivariate_feature_option: 38192, percentage_allocation: 10 }] }),
    ],
  };
  assert.deepEqual(environmentState(listing).weights, { 38192: 10 });
  assert.equal(environmentState(listing).enabled, true);
});

test("environmentState fails loudly when there is no environment default", () => {
  assert.throws(() => environmentState({ results: [row({ identity: 5 })] }));
  assert.throws(() => environmentState({}));
});
