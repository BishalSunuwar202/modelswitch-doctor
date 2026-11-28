import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoctorArgs, UsageError } from "./args.js";

const rejects = (argv: string[]) => assert.throws(() => parseDoctorArgs(argv), UsageError, JSON.stringify(argv));
const live = (argv: string[]) => {
  const a = parseDoctorArgs(argv);
  assert.ok(a.command !== "replay");
  return a;
};

test("doctor args: defaults", () => {
  assert.deepEqual(live(["check", "1412"]), {
    command: "check",
    id: 1412,
    env: "simulation",
    json: false,
    refresh: false,
    dryRun: false,
    override: null,
    rollback: false,
    marginPoints: -3,
  });
});

test("doctor args: env names map to Flagsmith environments", () => {
  assert.equal(live(["check", "1", "--env", "sim"]).env, "simulation");
  assert.equal(live(["check", "1", "--env=prod"]).env, "production");
  assert.equal(live(["check", "1", "--env", "dev"]).env, "development");
});

test("doctor args: flags in any order", () => {
  const a = live(["--refresh", "explain", "--json", "7"]);
  assert.equal(a.command, "explain");
  assert.equal(a.id, 7);
  assert.equal(a.json, true);
  assert.equal(a.refresh, true);
});

test("doctor args: rollout options", () => {
  const a = live(["rollout", "1412", "--dry-run", "--override", "  demo of the ship path  "]);
  assert.equal(a.dryRun, true);
  assert.equal(a.override, "demo of the ship path");
  assert.equal(live(["rollout", "1412", "--rollback"]).rollback, true);
});

test("doctor args: rejects a missing or unknown command", () => {
  rejects([]);
  rejects(["1412"]);
  rejects(["ship", "1412"]);
  rejects(["CHECK", "1412"]);
});

for (const bad of ["", "0", "-1", "1.5", "1e3", " 12", "12 ", "0x10", "01", "abc", "9007199254740993"]) {
  test(`doctor args: rejects experiment id ${JSON.stringify(bad)}`, () => rejects(["check", bad]));
}

test("doctor args: rejects a missing id or a second positional", () => {
  rejects(["check"]);
  rejects(["check", "1", "2"]);
});

test("doctor args: rejects bad --env values", () => {
  rejects(["check", "1", "--env"]);
  rejects(["check", "1", "--env", ""]);
  rejects(["check", "1", "--env", "production"]);
  rejects(["check", "1", "--env", "SIM"]);
  rejects(["check", "1", "--env", "sim", "--env", "prod"]);
});

test("doctor args: rejects unknown and repeated flags", () => {
  rejects(["check", "1", "--verbose"]);
  rejects(["check", "1", "--json", "--json"]);
  rejects(["check", "1", "--sim"]);
});

test("doctor args: --json only on check and explain", () => {
  rejects(["rollout", "1", "--json"]);
});

test("doctor args: rollout-only flags are rejected elsewhere", () => {
  rejects(["check", "1", "--dry-run"]);
  rejects(["explain", "1", "--override", "x"]);
  rejects(["check", "1", "--rollback"]);
});

test("doctor args: --override needs a real reason", () => {
  rejects(["rollout", "1", "--override"]);
  rejects(["rollout", "1", "--override", ""]);
  rejects(["rollout", "1", "--override", "   "]);
  rejects(["rollout", "1", "--override", "x".repeat(201)]);
  assert.equal(live(["rollout", "1", "--override", "x".repeat(200)]).override?.length, 200);
});

test("doctor args: --rollback can't be combined with --override", () => {
  rejects(["rollout", "1", "--rollback", "--override", "demo"]);
});

test("doctor args: replay takes one .json path and --json", () => {
  assert.deepEqual(parseDoctorArgs(["replay", "data/snapshots/simulation-experiment-1434.json"]), {
    command: "replay",
    file: "data/snapshots/simulation-experiment-1434.json",
    json: false,
    marginPoints: -3,
  });
  assert.deepEqual(parseDoctorArgs(["replay", "--json", "x.json"]), { command: "replay", file: "x.json", json: true, marginPoints: -3 });
});

test("doctor args: replay rejects a missing, extra or non-.json path", () => {
  rejects(["replay"]);
  rejects(["replay", ""]);
  rejects(["replay", "a.json", "b.json"]);
  rejects(["replay", "1434"]);
  rejects(["replay", "snapshot.txt"]);
  rejects(["replay", "snapshot.json.bak"]);
  rejects(["replay", ".json"]);
});

test("doctor args: replay rejects every live-only flag", () => {
  for (const extra of [["--env", "sim"], ["--refresh"], ["--dry-run"], ["--override", "demo"], ["--rollback"]]) {
    rejects(["replay", "x.json", ...extra]);
  }
  rejects(["replay", "x.json", "--json", "--json"]);
});

test("doctor args: check still wants an id, not a file", () => {
  rejects(["check", "data/snapshots/simulation-experiment-1412.json"]);
});

test("doctor args: --margin is the allowed drop in points, stored negative", () => {
  assert.equal(live(["check", "1", "--margin", "3"]).marginPoints, -3);
  assert.equal(live(["rollout", "1", "--margin=1.5"]).marginPoints, -1.5);
  assert.equal(live(["explain", "1", "--margin", "50"]).marginPoints, -50);
  assert.equal(live(["check", "1", "--margin", "0.5"]).marginPoints, -0.5);
  const r = parseDoctorArgs(["replay", "x.json", "--margin", "2"]);
  assert.equal(r.marginPoints, -2);
});

for (const bad of ["", "0", "0.0", "-3", "+3", "50.1", "51", "100", "1.25", "3.", ".5", "abc", "3pts", " 3", "1e1", "NaN", "Infinity"]) {
  test(`doctor args: rejects --margin ${JSON.stringify(bad)}`, () => rejects(["check", "1", `--margin=${bad}`]));
}

test("doctor args: --margin needs a value and can't repeat", () => {
  rejects(["check", "1", "--margin"]);
  rejects(["check", "1", "--margin", "2", "--margin", "3"]);
});
