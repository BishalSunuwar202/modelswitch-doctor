import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSimArgs } from "./args.js";

test("sim: defaults with only a prefix", () => {
  const args = parseSimArgs(["--prefix", "sim1"]);
  assert.equal(args.prefix, "sim1");
  assert.equal(args.count, 400);
  assert.equal(args.broken, false);
  assert.ok(Number.isInteger(args.seed));
});

test("sim: accepts valid values", () => {
  assert.deepEqual(parseSimArgs(["--prefix=broken1", "--count", "20", "--seed", "42", "--break"]), {
    prefix: "broken1",
    count: 20,
    seed: 42,
    broken: true,
  });
  assert.equal(parseSimArgs(["--prefix", "a", "--count", "2000"]).count, 2000);
  assert.equal(parseSimArgs(["--prefix", "a", "--seed", "0"]).seed, 0);
});

test("sim: rejects a missing prefix", () => {
  assert.throws(() => parseSimArgs([]));
  assert.throws(() => parseSimArgs(["--count", "20"]));
});

for (const bad of ["", "Sim_1", "a-b", "1sim", "abcdefghijklmnopq", "sim 1"]) {
  test(`sim: rejects --prefix ${JSON.stringify(bad)}`, () => {
    assert.throws(() => parseSimArgs([`--prefix=${bad}`]));
  });
}

for (const bad of ["", "0", "2001", "1.5", "-3", "abc"]) {
  test(`sim: rejects --count ${JSON.stringify(bad)}`, () => {
    assert.throws(() => parseSimArgs(["--prefix", "sim1", `--count=${bad}`]));
  });
}

for (const bad of ["", "1.5", "abc", "-1", "4294967296"]) {
  test(`sim: rejects --seed ${JSON.stringify(bad)}`, () => {
    assert.throws(() => parseSimArgs(["--prefix", "sim1", `--seed=${bad}`]));
  });
}

test("sim: rejects unknown flags and a valued --break", () => {
  assert.throws(() => parseSimArgs(["--prefix", "sim1", "--broken"]));
  assert.throws(() => parseSimArgs(["--prefix", "sim1", "--break=yes"]));
});
