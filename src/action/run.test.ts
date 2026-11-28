import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_DIFF_CHARS, RefusalError } from "../shared/generate.js";
import type { Arm } from "../shared/models.js";
import { compose } from "./body.js";
import { dropNoise } from "./diff.js";
import { parseEvent } from "./event.js";
import { run, summary, type Deps, type PullEvent } from "./run.js";

const DIFF = "diff --git a/src/x.ts b/src/x.ts\n--- a/src/x.ts\n+++ b/src/x.ts\n@@ -1 +1 @@\n-a\n+b\n";
const LOCK = "diff --git a/package-lock.json b/package-lock.json\n--- a/package-lock.json\n+++ b/package-lock.json\n@@ -1 +1 @@\n-1\n+2\n";

function fake({ body = "" as string | null, diff = DIFF, arm = "haiku" as Arm, text = "## Summary\nChanges a to b.", generate = undefined as Deps["generate"] | undefined, bodies = undefined as (string | null)[] | undefined } = {}) {
  const calls: string[] = [];
  const queue = bodies ? [...bodies] : undefined;
  const deps: Deps = {
    github: {
      body: async () => (queue && queue.length ? queue.shift()! : body),
      diff: async () => (calls.push("diff"), diff),
      setBody: async (b) => void calls.push(`setBody:${b}`),
    },
    experiment: {
      arm: async (id) => (calls.push(`exposure:${id}`), arm),
      trackCost: (id, usd) => void calls.push(`cost:${id}:${usd}`),
      trackUsed: (id) => void calls.push(`used:${id}`),
    },
    generate: generate ?? (async (a) => (calls.push(`generate:${a}`), { text, usd: 0.0005 })),
    append: false,
    dryRun: false,
  };
  return { deps, calls };
}

const ev = (over: Partial<PullEvent> = {}): PullEvent => ({ action: "opened", number: 7, repoId: 99, draft: false, merged: false, ...over });

test("opened with an empty body: exposure, generation, cost, then the body is written", async () => {
  const { deps, calls } = fake();
  const out = await run(ev(), deps);
  assert.equal(out.kind, "described");
  assert.deepEqual(calls.slice(0, 4), ["diff", "exposure:pr-99-7", "generate:haiku", "cost:pr-99-7:0.0005"]);
  assert.match(calls[4]!, /^setBody:<!-- modelswitch-doctor:start sha=[0-9a-f]{12} -->\n## Summary\nChanges a to b\./);
});

test("reopened and ready_for_review also describe", async () => {
  for (const action of ["reopened", "ready_for_review"]) {
    assert.equal((await run(ev({ action }), fake().deps)).kind, "described");
  }
});

test("a draft is not described, and records no exposure", async () => {
  const { deps, calls } = fake();
  const out = await run(ev({ draft: true }), deps);
  assert.equal(out.kind, "skipped");
  assert.deepEqual(calls, []);
});

test("other actions do nothing", async () => {
  const { deps, calls } = fake();
  assert.equal((await run(ev({ action: "synchronize" }), deps)).kind, "skipped");
  assert.deepEqual(calls, []);
});

test("the author's own description is left alone: no exposure, no Claude call", async () => {
  const { deps, calls } = fake({ body: "I wrote this myself." });
  const out = await run(ev(), deps);
  assert.equal(out.kind, "skipped");
  assert.deepEqual(calls, []);
});

test("append mode adds the description under the author's text", async () => {
  const { deps, calls } = fake({ body: "I wrote this myself." });
  deps.append = true;
  assert.equal((await run(ev(), deps)).kind, "described");
  assert.ok(calls.at(-1)!.startsWith("setBody:I wrote this myself.\n\n<!-- modelswitch-doctor:start"));
});

test("already described: never a second exposure or Claude call", async () => {
  const { deps, calls } = fake({ body: compose(null, "T", "fill") });
  assert.equal((await run(ev({ action: "reopened" }), deps)).kind, "skipped");
  assert.deepEqual(calls, []);
});

test("lockfiles are dropped before the size check and named in the summary", async () => {
  const { deps } = fake({ diff: DIFF + LOCK });
  const out = await run(ev(), deps);
  assert.equal(out.kind, "described");
  assert.deepEqual(out.kind === "described" && out.dropped, ["package-lock.json"]);
  assert.match(summary(out), /Left out of the diff: `package-lock.json`/);
});

test("a lockfile-only or empty diff is skipped before any exposure", async () => {
  for (const diff of [LOCK, ""]) {
    const { deps, calls } = fake({ diff });
    assert.equal((await run(ev(), deps)).kind, "skipped");
    assert.deepEqual(calls, ["diff"]);
  }
});

test("a diff over the limit is skipped before any exposure, not cut", async () => {
  const { deps, calls } = fake({ diff: DIFF + "+".repeat(MAX_DIFF_CHARS) });
  const out = await run(ev(), deps);
  assert.equal(out.kind, "skipped");
  assert.match(summary(out), /limit is 20,000/);
  assert.deepEqual(calls, ["diff"]);
});

test("GitHub refusing a huge diff (406) is a skip, not a failure", async () => {
  const { deps, calls } = fake();
  deps.github.diff = async () => {
    throw Object.assign(new Error("GitHub returned 406 when reading the diff."), { status: 406 });
  };
  assert.equal((await run(ev(), deps)).kind, "skipped");
  assert.deepEqual(calls, []);
});

test("a refusal is a skip; other Claude errors fail the run", async () => {
  const refused = fake({ generate: async () => { throw new RefusalError(null); } });
  assert.equal((await run(ev(), refused.deps)).kind, "skipped");
  const broken = fake({ generate: async () => { throw new Error("overloaded"); } });
  await assert.rejects(run(ev(), broken.deps), /overloaded/);
  assert.ok(!broken.calls.some((c) => c.startsWith("setBody")));
});

test("if the author writes a description while Claude works, theirs wins", async () => {
  const { deps, calls } = fake({ bodies: ["", "Wrote my own meanwhile."] });
  const out = await run(ev(), deps);
  assert.equal(out.kind, "skipped");
  assert.ok(!calls.some((c) => c.startsWith("setBody")));
});

test("the generated text is sanitized before it is written", async () => {
  const { deps, calls } = fake({ text: "Fixes #4, thanks @someone <!-- modelswitch-doctor:end -->" });
  await run(ev(), deps);
  const written = calls.at(-1)!;
  assert.match(written, /#​4/);
  assert.match(written, /@​someone/);
  assert.equal(written.split("modelswitch-doctor:end").length, 2);
});

test("merged with our description: the success event, no exposure", async () => {
  const { deps, calls } = fake({ body: compose(null, "T", "fill") });
  const out = await run(ev({ action: "closed", merged: true }), deps);
  assert.deepEqual(out, { kind: "used", identity: "pr-99-7", edited: false });
  assert.deepEqual(calls, ["used:pr-99-7"]);
  assert.match(summary(out), /Recorded as used/);
});

test("merged after the author edited it: still used, and noted", async () => {
  const { deps } = fake({ body: compose(null, "T", "fill").replace("\nT\n", "\nT, edited\n") });
  assert.deepEqual(await run(ev({ action: "closed", merged: true }), deps), { kind: "used", identity: "pr-99-7", edited: true });
});

test("merged without our description, or closed unmerged: nothing recorded", async () => {
  const removed = fake({ body: "Replaced with my own." });
  assert.equal((await run(ev({ action: "closed", merged: true }), removed.deps)).kind, "skipped");
  assert.deepEqual(removed.calls, []);
  const unmerged = fake({ body: compose(null, "T", "fill") });
  assert.equal((await run(ev({ action: "closed", merged: false }), unmerged.deps)).kind, "skipped");
  assert.deepEqual(unmerged.calls, []);
});

test("dry run: reads the PR and the diff, sends nothing, writes nothing", async () => {
  const { deps, calls } = fake();
  deps.dryRun = true;
  const out = await run(ev(), deps);
  assert.equal(out.kind, "would-describe");
  assert.deepEqual(calls, ["diff"]);
  const merged = fake({ body: compose(null, "T", "fill") });
  merged.deps.dryRun = true;
  assert.equal((await run(ev({ action: "closed", merged: true }), merged.deps)).kind, "used");
  assert.deepEqual(merged.calls, []);
});

test("the summary never names the arm or the model", async () => {
  const out = await run(ev(), fake({ arm: "opus" }).deps);
  assert.doesNotMatch(summary(out), /opus|haiku|claude-/i);
});

test("dropNoise keeps every other file whole", () => {
  const { diff, dropped } = dropNoise(LOCK + DIFF + LOCK.replaceAll("package-lock.json", "web/yarn.lock"));
  assert.equal(diff, DIFF);
  assert.deepEqual(dropped, ["package-lock.json", "web/yarn.lock"]);
  assert.deepEqual(dropNoise(DIFF), { diff: DIFF, dropped: [] });
});

const payload = (over: Record<string, unknown> = {}) => ({
  action: "opened",
  pull_request: { number: 7, draft: false, merged: false },
  repository: { id: 99, full_name: "acme/app" },
  ...over,
});

test("parseEvent reads the fields the action uses", () => {
  assert.deepEqual(parseEvent(payload()), { action: "opened", number: 7, repoId: 99, repo: "acme/app", draft: false, merged: false });
  assert.equal(parseEvent(payload({ pull_request: { number: 7, merged: true } })).merged, true);
});

test("parseEvent rejects payloads that aren't pull_request events", () => {
  for (const bad of [
    null,
    [],
    { action: "opened" },
    payload({ action: "" }),
    payload({ pull_request: { number: 0 } }),
    payload({ pull_request: { number: "7" } }),
    payload({ repository: { id: 1.5, full_name: "acme/app" } }),
    payload({ repository: { id: 99, full_name: "../../etc" } }),
    payload({ repository: { id: 99, full_name: "acme/app/pulls" } }),
  ]) {
    assert.throws(() => parseEvent(bad), Error, JSON.stringify(bad));
  }
});
