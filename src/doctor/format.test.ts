import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildReport, type Snapshot } from "./verdict.js";
import { formatReport } from "./format.js";

const load = (id: number): Snapshot =>
  JSON.parse(readFileSync(new URL(`../../data/snapshots/simulation-experiment-${id}.json`, import.meta.url), "utf8"));

test("format: 1412 prints five lines with the key numbers", () => {
  const lines = formatReport(buildReport(load(1412))).split("\n");
  assert.equal(lines.length, 5);
  assert.match(lines[0]!, /^Verdict: KEEP_CONTROL/);
  assert.match(lines[1]!, /control 184, haiku 216/);
  assert.match(lines[1]!, /p = 0\.110/);
  assert.match(lines[2]!, /57\.6%.*50\.0%/);
  assert.match(lines[2]!, /−7\.6 pts/);
  assert.match(lines[2]!, /\[−17\.4, \+2\.2\]/);
  assert.match(lines[3]!, /−97\.3%/);
  assert.match(lines[4]!, /^Reason: /);
  assert.match(lines[4]!, /−17\.4/);
  assert.doesNotMatch(lines[4]!, /-\d/);
});

test("format: 1434 names the unknown key and marks metrics as untrusted", () => {
  const lines = formatReport(buildReport(load(1434))).split("\n");
  assert.equal(lines.length, 5);
  assert.match(lines[0]!, /^Verdict: BROKEN/);
  assert.match(lines[1]!, /opus 196 \(unknown key\)/);
  assert.match(lines[2]!, /not judged/);
  assert.doesNotMatch(lines[2]!, /CI/);
  assert.match(lines[3]!, /not judged/);
});
