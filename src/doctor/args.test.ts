import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDoctorArgs, UsageError } from "./args.js";

const rejects = (argv: string[]) => assert.throws(() => parseDoctorArgs(argv), UsageError, JSON.stringify(argv));

test("doctor args: defaults", () => {
  assert.deepEqual(parseDoctorArgs(["check", "1412"]), {
    command: "check",
    id: 1412,
    env: "simulation",
    json: false,
    refresh: false,
    dryRun: false,
    override: null,
    rollback: false,
  });
});

test("doctor args: env names map to Flagsmith environments", () => {
  assert.equal(parseDoctorArgs(["check", "1", "--env", "sim"]).env, "simulation");
  assert.equal(parseDoctorArgs(["check", "1", "--env=prod"]).env, "production");
  assert.equal(parseDoctorArgs(["check", "1", "--env", "dev"]).env, "development");
});

test("doctor args: flags in any order", () => {
  const a = parseDoctorArgs(["--refresh", "explain", "--json", "7"]);
  assert.equal(a.command, "explain");
  assert.equal(a.id, 7);
  assert.equal(a.json, true);
  assert.equal(a.refresh, true);
});

test("doctor args: rollout options", () => {
  const a = parseDoctorArgs(["rollout", "1412", "--dry-run", "--override", "  demo of the ship path  "]);
  assert.equal(a.dryRun, true);
  assert.equal(a.override, "demo of the ship path");
  assert.equal(parseDoctorArgs(["rollout", "1412", "--rollback"]).rollback, true);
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
  assert.equal(parseDoctorArgs(["rollout", "1", "--override", "x".repeat(200)]).override?.length, 200);
});

test("doctor args: --rollback can't be combined with --override", () => {
  rejects(["rollout", "1", "--rollback", "--override", "demo"]);
});
