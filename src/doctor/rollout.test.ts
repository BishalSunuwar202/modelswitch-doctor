import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildReport, type Report, type Snapshot, type Verdict } from "./verdict.js";
import { planRollout, runRollout, type FlagState, type RolloutContext, type RolloutDeps } from "./rollout.js";
import type { LogRow } from "./log.js";

const base = buildReport(
  JSON.parse(readFileSync(new URL("../../data/snapshots/simulation-experiment-1412.json", import.meta.url), "utf8")) as Snapshot,
);
const OPTION = base.feature.options[0]!.id;

function report(verdict: Verdict, status = "running"): Report {
  return { ...base, verdict, experiment: { ...base.experiment, status } };
}

function ctx(r: Report, extra: Partial<RolloutContext> = {}): RolloutContext {
  return { report: r, env: "simulation", id: r.experiment.id, dryRun: false, override: null, rollback: false, ...extra };
}

// Fake Flagsmith + terminal. `answers` are typed in order; the weight takes effect unless `stuck`.
function fakes(opts: { weight?: number; answers?: string[]; isTTY?: boolean; stuck?: boolean } = {}) {
  const calls: string[] = [];
  const rows: LogRow[] = [];
  const out: string[] = [];
  const questions: string[] = [];
  let weight = opts.weight ?? 0;
  const answers = [...(opts.answers ?? [])];
  const deps: RolloutDeps = {
    api: {
      flagState: async (): Promise<FlagState> => ({ enabled: true, value: "opus", weights: { [OPTION]: weight } }),
      complete: async () => {
        calls.push("complete:control");
      },
      setWeight: async (percent) => {
        calls.push(`weight:${percent}`);
        if (!opts.stuck) weight = percent;
      },
      saveSnapshot: async () => {
        calls.push("snapshot");
        return "data/snapshots/simulation-experiment-1412.json";
      },
    },
    prompt: {
      isTTY: opts.isTTY ?? true,
      ask: async (q) => {
        questions.push(q);
        return answers.shift() ?? "";
      },
    },
    log: async (row) => {
      rows.push(row);
    },
    out: (line) => out.push(line),
  };
  return { deps, calls, rows, out, questions };
}

const writes = (calls: string[]) => calls.filter((c) => c !== "snapshot");

for (const verdict of ["BROKEN", "NEED_MORE_DATA"] as const) {
  test(`rollout refuses ${verdict}, even with --override`, async () => {
    for (const override of [null, "demo"]) {
      const f = fakes({ answers: ["yes"] });
      const code = await runRollout(ctx(report(verdict), { override }), f.deps);
      assert.equal(code, 1);
      assert.deepEqual(f.calls, []);
      assert.equal(f.questions.length, 0);
      assert.match(f.rows.at(-1)!.result, /refused/i);
    }
  });
}

test("KEEP_CONTROL on a running experiment: snapshot, then complete as control after yes", async () => {
  const f = fakes({ answers: ["yes"] });
  assert.equal(await runRollout(ctx(report("KEEP_CONTROL")), f.deps), 0);
  assert.deepEqual(f.calls, ["snapshot", "complete:control"]);
  assert.equal(f.questions.length, 1);
  assert.ok(f.rows.some((r) => r.approval === "human typed yes"));
});

test("KEEP_CONTROL on a completed experiment: nothing to do", async () => {
  const f = fakes();
  assert.equal(await runRollout(ctx(report("KEEP_CONTROL", "completed")), f.deps), 0);
  assert.deepEqual(f.calls, []);
});

test("SHIP_VARIANT on a running experiment: complete, then 10 → 50 → 100", async () => {
  const f = fakes({ answers: ["yes", "yes", "yes", "yes"] });
  assert.equal(await runRollout(ctx(report("SHIP_VARIANT")), f.deps), 0);
  assert.deepEqual(f.calls, ["snapshot", "complete:control", "weight:10", "weight:50", "weight:100"]);
  assert.equal(f.questions.length, 4);
});

test("ship ramp says once that Flagsmith records rollout_decision=control, and in every ramp log row", async () => {
  const f = fakes({ answers: ["yes", "yes", "yes", "yes"] });
  await runRollout(ctx(report("SHIP_VARIANT")), f.deps);
  assert.equal(f.out.filter((l) => /records rollout_decision=control because the ramp/.test(l)).length, 1);
  const ramp = f.rows.filter((r) => /weight/.test(r.action) && r.approval === "human typed yes");
  assert.equal(ramp.length, 3);
  for (const r of ramp) assert.match(r.result, /rollout_decision=control/);
});

test("every step shows the flag state and the rollback command before asking", async () => {
  const f = fakes({ answers: ["yes", "yes", "yes", "yes"] });
  await runRollout(ctx(report("SHIP_VARIANT")), f.deps);
  const text = f.out.join("\n");
  assert.equal((text.match(/npm run doctor -- rollout 1412 --env sim --rollback/g) ?? []).length, 4);
  assert.equal((text.match(/pr_model on simulation:/g) ?? []).length >= 4, true);
});

test("--override takes KEEP_CONTROL down the ship path and logs the reason", async () => {
  const f = fakes({ answers: ["yes", "yes", "yes"] });
  const code = await runRollout(ctx(report("KEEP_CONTROL", "completed"), { override: "demo of the ship path" }), f.deps);
  assert.equal(code, 0);
  assert.deepEqual(f.calls, ["weight:10", "weight:50", "weight:100"]);
  assert.ok(f.rows.some((r) => r.approval === "override: demo of the ship path"));
});

test("resumes from the current weight", async () => {
  const f = fakes({ weight: 50, answers: ["yes"] });
  assert.equal(await runRollout(ctx(report("SHIP_VARIANT", "completed")), f.deps), 0);
  assert.deepEqual(f.calls, ["weight:100"]);
});

test("already at 100%: nothing to do", async () => {
  const f = fakes({ weight: 100 });
  assert.equal(await runRollout(ctx(report("SHIP_VARIANT", "completed")), f.deps), 0);
  assert.deepEqual(f.calls, []);
});

test("anything but yes stops before any write", async () => {
  for (const answer of ["y", "YES ", "no", ""]) {
    const f = fakes({ answers: [answer] });
    assert.equal(await runRollout(ctx(report("SHIP_VARIANT")), f.deps), 1, answer);
    assert.deepEqual(writes(f.calls), [], answer);
    assert.match(f.rows.at(-1)!.approval, /declined/);
  }
});

test("a decline mid-ramp stops there", async () => {
  const f = fakes({ answers: ["yes", "yes", "no"] });
  assert.equal(await runRollout(ctx(report("SHIP_VARIANT")), f.deps), 1);
  assert.deepEqual(writes(f.calls), ["complete:control", "weight:10"]);
});

test("non-TTY stdin means no approval: refuse without writing", async () => {
  const f = fakes({ isTTY: false, answers: ["yes"] });
  assert.equal(await runRollout(ctx(report("KEEP_CONTROL")), f.deps), 1);
  assert.deepEqual(f.calls, []);
  assert.equal(f.questions.length, 0);
});

test("--dry-run prints every step, asks nothing and writes nothing, even without a TTY", async () => {
  const f = fakes({ isTTY: false });
  assert.equal(await runRollout(ctx(report("SHIP_VARIANT"), { dryRun: true }), f.deps), 0);
  assert.deepEqual(f.calls, []);
  assert.equal(f.questions.length, 0);
  const steps = f.rows.filter((r) => r.approval === "dry-run");
  assert.equal(steps.length, 4);
});

test("a weight that doesn't take effect stops the ramp", async () => {
  const f = fakes({ stuck: true, answers: ["yes", "yes", "yes", "yes"] });
  assert.equal(await runRollout(ctx(report("SHIP_VARIANT")), f.deps), 1);
  assert.deepEqual(writes(f.calls), ["complete:control", "weight:10"]);
  assert.match(f.rows.at(-1)!.result, /verify failed/i);
});

test("--rollback sets the weight to 0 whatever the verdict", async () => {
  const f = fakes({ weight: 50, answers: ["yes"] });
  assert.equal(await runRollout(ctx(report("BROKEN", "completed"), { rollback: true }), f.deps), 0);
  assert.deepEqual(f.calls, ["weight:0"]);
});

test("production asks for the word production, not yes", async () => {
  const no = fakes({ answers: ["yes"] });
  assert.equal(await runRollout(ctx(report("KEEP_CONTROL"), { env: "production" }), no.deps), 1);
  assert.deepEqual(writes(no.calls), []);
  assert.match(no.questions[0]!, /production/);
  const ok = fakes({ answers: ["production"] });
  assert.equal(await runRollout(ctx(report("KEEP_CONTROL"), { env: "production" }), ok.deps), 0);
  assert.deepEqual(writes(ok.calls), ["complete:control"]);
});

test("planRollout: the ship path needs exactly one variant", () => {
  const multi = { ...report("SHIP_VARIANT"), arms: { control: "control", variants: ["a", "b"] } };
  assert.equal(planRollout(ctx(multi), 0).kind, "refuse");
});
