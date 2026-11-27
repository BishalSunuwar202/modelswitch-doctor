import { test } from "node:test";
import assert from "node:assert/strict";
import { exposurePayload } from "./exposure.js";

const enrolled = { enabled: true, value: "haiku", variant: "haiku", experiment: { id: 1434, inExperiment: true } };

test("exposure: sends the variant key and experiment_id, like getExperimentFlag", () => {
  assert.deepEqual(exposurePayload(enrolled), { ok: true, value: "haiku", metadata: { experiment_id: 1434 } });
  // Control's variant key is "control" even though the flag value is "opus".
  assert.deepEqual(exposurePayload({ ...enrolled, value: "opus", variant: "control" }), {
    ok: true,
    value: "control",
    metadata: { experiment_id: 1434 },
  });
});

test("exposure: never falls back to the flag value when the variant is missing", () => {
  assert.deepEqual(exposurePayload({ ...enrolled, variant: undefined }), { ok: false, reason: "no variant" });
});

test("exposure: needs an experiment the identity is enrolled in", () => {
  assert.deepEqual(exposurePayload({ ...enrolled, experiment: undefined }), { ok: false, reason: "no experiment" });
  assert.deepEqual(exposurePayload({ ...enrolled, experiment: { id: 1434, inExperiment: false } }), {
    ok: false,
    reason: "not enrolled",
  });
});

test("exposure: skips a disabled feature", () => {
  assert.deepEqual(exposurePayload({ ...enrolled, enabled: false }), { ok: false, reason: "feature disabled" });
});
