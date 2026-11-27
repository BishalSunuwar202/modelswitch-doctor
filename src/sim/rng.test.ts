import { test } from "node:test";
import assert from "node:assert/strict";
import { createRng } from "./rng.js";

test("rng: same seed gives the same sequence, a different seed does not", () => {
  const a = createRng(42);
  const b = createRng(42);
  const c = createRng(43);
  const seqA = Array.from({ length: 5 }, a);
  assert.deepEqual(seqA, Array.from({ length: 5 }, b));
  assert.notDeepEqual(seqA, Array.from({ length: 5 }, c));
});

test("rng: values stay in [0, 1) and average near 0.5", () => {
  const rng = createRng(7);
  const values = Array.from({ length: 10_000 }, rng);
  assert.ok(values.every((v) => v >= 0 && v < 1));
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  assert.ok(Math.abs(mean - 0.5) < 0.02, `mean ${mean}`);
});
