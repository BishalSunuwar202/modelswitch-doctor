import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_USD_CAP, parseBankArgs } from "./args.js";

test("bank: defaults", () => {
  assert.deepEqual(parseBankArgs([]), { maxUsd: MAX_USD_CAP, limit: undefined });
});

test("bank: accepts valid values", () => {
  assert.deepEqual(parseBankArgs(["--max-usd", "0.5", "--limit", "2"]), { maxUsd: 0.5, limit: 2 });
  assert.equal(parseBankArgs(["--max-usd=2.5"]).maxUsd, 2.5);
});

for (const bad of ["", "abc", "0", "-1", "2.51", "Infinity", "1e9"]) {
  test(`bank: rejects --max-usd ${JSON.stringify(bad)}`, () => {
    assert.throws(() => parseBankArgs(["--max-usd", bad]));
  });
}

for (const bad of ["", "0", "1.5", "-2", "abc", "3x"]) {
  test(`bank: rejects --limit ${JSON.stringify(bad)}`, () => {
    assert.throws(() => parseBankArgs([`--limit=${bad}`]));
  });
}

test("bank: rejects unknown flags and positionals", () => {
  assert.throws(() => parseBankArgs(["--max", "1"]));
  assert.throws(() => parseBankArgs(["extra"]));
});
