import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport, type Snapshot } from "./verdict.js";
import { formatReport, MAX_LINE } from "./format.js";
import { load, shipSnapshot, synthetic } from "./fixtures.js";

const LABELS = ["Experiment", "Integrity", "Confidence", "Business", "Verdict"];
const text = (s: Snapshot) => formatReport(buildReport(s));

// The lines of one labelled section: its label line plus the indented lines under it.
function section(out: string, label: string): string[] {
  const lines = out.split("\n");
  const start = lines.findIndex((l) => l.startsWith(`${label} `));
  assert.ok(start >= 0, `no ${label} section in:\n${out}`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => !l.startsWith(" "));
  return [lines[start]!, ...(end < 0 ? rest : rest.slice(0, end))];
}

function assertReadable(out: string) {
  for (const l of out.split("\n")) assert.ok(l.length <= MAX_LINE, `line over ${MAX_LINE} chars: ${l}`);
  assert.doesNotMatch(out, /worse/i);
  assert.doesNotMatch(out, /(^|[\s(\[])-\d/m, "uses a real minus sign");
}

test("format: sections appear in order with aligned labels", () => {
  const out = text(load(1412));
  const starts = out.split("\n").filter((l) => !l.startsWith(" ")).map((l) => l.split(" ")[0]);
  assert.deepEqual(starts, LABELS);
  for (const label of LABELS) assert.match(section(out, label)[0]!, new RegExp(`^${label} +\\S`));
  assert.equal(section(out, "Integrity")[0]!.indexOf("✔"), "Experiment  ".length);
});

test("format: 1412 integrity is all ✔, with the SRM p-value under traffic split", () => {
  const out = text(load(1412));
  const integrity = section(out, "Integrity");
  assert.equal(integrity.length, 5);
  for (const l of integrity) assert.match(l, /✔ /);
  assert.match(integrity.join("\n"), /✔ traffic split +planned 50\/50, χ² p = 0\.110/);
  assertReadable(out);
});

test("format: 1412 confidence is the primary metric's gap only", () => {
  const conf = section(text(load(1412)), "Confidence").join("\n");
  assert.match(conf, /control 57\.6% \(106\/184\)/);
  assert.match(conf, /haiku 50\.0% \(108\/216\)/);
  assert.match(conf, /gap −7\.6 pts, 95% CI \[−17\.4, \+2\.2\]/);
  assert.doesNotMatch(conf, /χ²|SRM|p = /);
});

test("format: 1412 business shows cost and the failed quality test, worded as not shown", () => {
  const biz = section(text(load(1412)), "Business").join("\n");
  assert.match(biz, /control \$0\.0191, haiku \$0\.000516 \(−97\.3%\)/);
  assert.match(biz, /quality limit −3 pts on copy rate → not met: could not show haiku is within 3 pts/);
});

test("format: 1412 verdict line", () => {
  const verdict = section(text(load(1412)), "Verdict").join(" ");
  assert.match(verdict, /^Verdict +KEEP_CONTROL: /);
  assert.match(verdict, /could not show haiku is within 3 points of control on copy rate/i);
  assert.match(verdict, /−17\.4/);
});

test("format: 1434 integrity marks the unknown key, skips the split, warns on metrics", () => {
  const out = text(load(1434));
  const integrity = section(out, "Integrity").join("\n");
  assert.match(integrity, /✔ experiment found/);
  assert.match(integrity, /✘ variant names +unknown key "opus": 196 exposures \(57\.8%\)/);
  assert.match(integrity, /– traffic split +not tested/);
  assert.match(integrity, /! metrics complete +Flagsmith's own inference is null/);
  assertReadable(out);
});

test("format: BROKEN data shows no confidence or business numbers", () => {
  for (const s of [load(1434), synthetic({ exposures: { control: 150, haiku: 250 } })]) {
    const out = text(s);
    for (const label of ["Confidence", "Business"]) {
      const lines = section(out, label);
      assert.deepEqual(lines, [`${label.padEnd(12)}not evaluated: integrity failed`]);
    }
    assert.match(section(out, "Verdict")[0]!, /^Verdict +BROKEN: /);
    assertReadable(out);
  }
});

test("format: NEED_MORE_DATA shows the numbers and how many more are needed", () => {
  const out = text(synthetic({ exposures: { control: 30, haiku: 40 } }));
  const conf = section(out, "Confidence").join("\n");
  assert.match(conf, /control \d+\.\d% \(18\/30\)/);
  assert.match(conf, /needs: control 20 more exposures; haiku 10 more exposures/);
  assertReadable(out);
});

test("format: SHIP_VARIANT says the quality limit is met", () => {
  const out = text(shipSnapshot());
  assert.match(section(out, "Business").join("\n"), /quality limit −3 pts on copy rate → met: haiku is within 3 pts/);
  assert.match(section(out, "Verdict")[0]!, /^Verdict +SHIP_VARIANT: /);
  assertReadable(out);
});

test("format: variant names come from the data", () => {
  const s = synthetic({ exposures: { control: 4000, sonnet: 4000 }, copies: { control: 2400, sonnet: 2396 } }) as any;
  s.experiment.feature.multivariate_options[0].key = "sonnet";
  const out = text(s);
  assert.match(out, /sonnet is within 3 pts/);
  assert.doesNotMatch(out, /haiku/);
  const keep = synthetic({ exposures: { control: 184, sonnet: 216 }, copies: { control: 106, sonnet: 108 } }) as any;
  keep.experiment.feature.multivariate_options[0].key = "sonnet";
  const keepOut = text(keep);
  assert.match(keepOut, /could not show sonnet is within 3 pts/);
  assert.doesNotMatch(keepOut, /haiku/);
});

test("format: long reasons wrap under the label instead of running past the limit", () => {
  const verdict = section(text(load(1434)), "Verdict");
  assert.ok(verdict.length > 1, "1434's reason is long enough to wrap");
  for (const l of verdict.slice(1)) assert.match(l, /^ {12}\S/);
});

test("format: the metric's own name and the chosen margin, never a hard-coded copy rate", () => {
  const s = shipSnapshot() as any;
  s.experiment.metrics[0].metric_name = "Checkout rate";
  const out = formatReport(buildReport(s, undefined, { marginPoints: -2.5 }));
  assert.match(section(out, "Business").join("\n"), /quality limit −2\.5 pts on checkout rate → met: haiku is within 2\.5 pts/);
  assert.match(section(out, "Verdict").join(" "), /keeps the checkout rate within 2\.5 points of control .* > −2\.5\)/);
  assert.doesNotMatch(out, /copy/i);
});
