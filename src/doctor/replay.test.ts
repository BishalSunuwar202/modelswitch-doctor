import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildReport } from "./verdict.js";
import { MAX_LINE } from "./format.js";
import { explainPathFor, formatReplay, MAX_SNAPSHOT_BYTES, readSnapshotFile, replayRollout, ReplayError } from "./replay.js";
import { load, shipSnapshot, snapshotFile } from "./fixtures.js";

const file1412 = fileURLToPath(snapshotFile(1412));
const file1434 = fileURLToPath(snapshotFile(1434));

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "doctor-replay-"));
}
async function rejectsWith(path: string, pattern: RegExp) {
  await assert.rejects(readSnapshotFile(path), (err: Error) => {
    assert.ok(err instanceof ReplayError, `expected ReplayError, got ${err.name}: ${err.message}`);
    assert.match(err.message, pattern);
    return true;
  });
}

test("replay file: the saved snapshots load", async () => {
  const s = await readSnapshotFile(file1412);
  assert.equal(s.experiment.id, 1412);
  assert.equal(buildReport(s).verdict, "KEEP_CONTROL");
});

test("replay file: a missing file is a clear error", async () => {
  await rejectsWith(join(tempDir(), "nope.json"), /no such file/);
});

test("replay file: a directory or other non-regular file is refused", async () => {
  const dir = join(tempDir(), "looks-like.json");
  mkdirSync(dir);
  await rejectsWith(dir, /not a regular file/);
});

test("replay file: files over 10 MB are refused before parsing", async () => {
  assert.equal(MAX_SNAPSHOT_BYTES, 10 * 1024 * 1024);
  const big = join(tempDir(), "big.json");
  writeFileSync(big, "x".repeat(MAX_SNAPSHOT_BYTES + 1)); // not JSON either: size must be checked first
  await rejectsWith(big, /larger than 10 MB/);
});

test("replay file: bad JSON is a clear error", async () => {
  const bad = join(tempDir(), "bad.json");
  writeFileSync(bad, "{ not json");
  await rejectsWith(bad, /not valid JSON/);
});

test("replay file: the wrong shape names the first bad field", async () => {
  const dir = tempDir();
  const cases: [unknown, RegExp][] = [
    [[], /snapshot must be an object/],
    [{}, /experiment must be an object/],
    [{ experiment: { id: "1412" } }, /experiment\.id must be a number/],
    [{ ...load(1412), results: {} }, /results\.results must be an object/],
  ];
  const optionKey = load(1412) as any;
  optionKey.experiment.feature.multivariate_options[0].key = 7;
  cases.push([optionKey, /experiment\.feature\.multivariate_options\[0\]\.key must be a string/]);
  const metricVariants = load(1412) as any;
  metricVariants.results.results.payload.metrics[1].variants = null;
  cases.push([metricVariants, /results\.results\.payload\.metrics\[1\]\.variants must be an object/]);
  for (const [i, [value, pattern]] of cases.entries()) {
    const f = join(dir, `shape-${i}.json`);
    writeFileSync(f, JSON.stringify(value));
    await rejectsWith(f, pattern);
  }
});

test("replay rollout: KEEP_CONTROL from a running snapshot says what it assumes", () => {
  const s = load(1412);
  const lines = replayRollout(buildReport(s), s);
  assert.match(lines[0]!, /^read-only, from snapshot state taken 2026-11-27T13:25:48Z; assumes haiku weight 0%/);
  assert.match(lines.join("\n"), /would complete experiment 1412 as control/);
  assert.match(lines.join("\n"), /status was running; live state may differ: npm run doctor -- check 1412/);
});

test("replay rollout: BROKEN is refused", () => {
  const s = load(1434);
  assert.match(replayRollout(buildReport(s), s).join("\n"), /refused: verdict is BROKEN/);
});

test("replay rollout: SHIP_VARIANT would complete, then ramp", () => {
  const s = shipSnapshot();
  assert.match(replayRollout(buildReport(s), s).join("\n"), /would complete experiment 1412 as control, then ramp haiku 10 → 50 → 100/);
});

test("replay rollout: a completed KEEP_CONTROL snapshot has nothing to do", () => {
  const s = load(1412) as any;
  s.experiment.status = "completed";
  s.experiment.rollout_decision = "control";
  assert.match(replayRollout(buildReport(s), s).join("\n"), /nothing to do: experiment 1412 is already completed/);
});

test("replay: the saved explanation is found next to the snapshot, or not at all", () => {
  assert.match(explainPathFor(file1412) ?? "", /data\/explain\/simulation-experiment-1412\.txt$/);
  const lone = join(tempDir(), "snapshots");
  mkdirSync(lone);
  writeFileSync(join(lone, "x.json"), "{}");
  assert.equal(explainPathFor(join(lone, "x.json")), null);
});

test("replay: the text has a header, the report, the rollout and the explanation path", () => {
  const out = formatReplay(file1412, load(1412));
  const labels = out.split("\n").filter((l) => !l.startsWith(" ")).map((l) => l.split(" ")[0]);
  assert.deepEqual(labels, ["Replay", "Experiment", "Integrity", "Confidence", "Business", "Verdict", "Rollout", "Explained"]);
  assert.match(out, /^Replay +.*simulation-experiment-1412\.json \(offline: no keys, no network\)/);
  assert.doesNotMatch(out, /Saved Claude|Verdict: KEEP/, "prints the path, not the explanation text");
  for (const l of out.split("\n")) assert.ok(l.length <= MAX_LINE, `line over ${MAX_LINE}: ${l}`);
});

// End to end: the real CLI, with both keys unset, run from an empty temp dir (so dotenv finds no .env)
// and with fetch replaced by a function that throws, so any network call fails the run.
const tsxLoader = import.meta.resolve("tsx");
const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
function runOffline(...args: string[]) {
  const cwd = tempDir();
  const preload = join(cwd, "no-network.mjs");
  writeFileSync(preload, 'globalThis.fetch = () => { throw new Error("network blocked by the replay test"); };\n');
  const env = { ...process.env };
  delete env.FLAGSMITH_ADMIN_API_KEY;
  delete env.ANTHROPIC_API_KEY;
  const r = spawnSync(process.execPath, ["--import", tsxLoader, "--import", pathToFileURL(preload).href, cli, ...args], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 30_000,
  });
  rmSync(cwd, { recursive: true, force: true });
  return r;
}

test("replay e2e: 1412 and 1434 run with no keys and no network", () => {
  for (const [file, verdict, rollout] of [
    [file1412, "KEEP_CONTROL", /would complete experiment 1412 as control/],
    [file1434, "BROKEN", /refused: verdict is BROKEN/],
  ] as const) {
    const r = runOffline("replay", file);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^Verdict +${verdict}: `, "m"));
    assert.match(r.stdout, /^Integrity +/m);
    assert.match(r.stdout, rollout);
    assert.match(r.stdout, /^Explained +.*data\/explain\/simulation-experiment-14\d\d\.txt$/m);
    assert.doesNotMatch(r.stderr, /network blocked/);
  }
});

test("replay e2e: --json carries the report, integrity and the rollout plan", () => {
  const r = runOffline("replay", file1434, "--json");
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.report.verdict, "BROKEN");
  assert.equal(j.report.integrity.find((i: any) => i.name === "variant names").status, "fail");
  assert.equal(j.rollout.kind, "refuse");
  assert.match(j.explanation, /simulation-experiment-1434\.txt$/);
});

test("replay e2e: a bad file exits 1, a bad argument exits 2", () => {
  const dir = tempDir();
  const bad = join(dir, "bad.json");
  writeFileSync(bad, "{");
  const r1 = runOffline("replay", bad);
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /not valid JSON/);
  const r2 = runOffline("replay", "snapshot.txt");
  assert.equal(r2.status, 2);
  assert.match(r2.stderr, /\.json/);
});

test("replay e2e: the saved explanation text itself is not printed", () => {
  const r = runOffline("replay", file1412);
  const explanation = readFileSync(explainPathFor(file1412)!, "utf8").split("\n").find((l) => l.trim().length > 40)!;
  assert.ok(!r.stdout.includes(explanation.trim()));
});

test("replay e2e: --margin changes the verdict on the same snapshot", () => {
  const r = runOffline("replay", file1412, "--json", "--margin", "20");
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.report.verdict, "SHIP_VARIANT");
  assert.equal(j.report.primary.marginPoints, -20);
});
