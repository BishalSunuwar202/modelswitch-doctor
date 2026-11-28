import { test } from "node:test";
import assert from "node:assert/strict";
import { block, compose, findKept, FOOTER, plan, prIdentity, sanitize, textHash } from "./body.js";

test("identity is one per pull request and holds no username", () => {
  assert.equal(prIdentity(123, 7), "pr-123-7");
  assert.match(prIdentity(987654321, 4242), /^[A-Za-z0-9_-]{1,64}$/); // the app's identity rule
});

test("plan: an empty body is filled", () => {
  for (const body of [null, "", "  \n", "<!-- template: describe your change -->\n\n"]) {
    assert.deepEqual(plan(body, { append: false }), { action: "fill" }, JSON.stringify(body));
  }
});

test("plan: the author's own text is left alone unless appending is on", () => {
  assert.equal(plan("Fixes the login bug.", { append: false }).action, "skip");
  assert.match((plan("Fixes the login bug.", { append: false }) as { reason: string }).reason, /MODELSWITCH_APPEND/);
  assert.deepEqual(plan("Fixes the login bug.", { append: true }), { action: "append" });
});

test("plan: a body that already has our block is never described twice", () => {
  const body = compose(null, "## Summary\nx", "fill");
  assert.equal(plan(body, { append: false }).action, "skip");
  assert.equal(plan(body, { append: true }).action, "skip");
});

test("compose: fill replaces, append keeps the author's text first", () => {
  assert.equal(compose(null, "T", "fill"), block("T"));
  const appended = compose("Mine.\n\n", "T", "append");
  assert.ok(appended.startsWith("Mine.\n\n<!-- modelswitch-doctor:start"));
  assert.ok(appended.includes(FOOTER));
});

test("findKept: an untouched block is kept and not edited", () => {
  assert.deepEqual(findKept(compose(null, "## Summary\nAdds X.", "fill")), { kept: true, edited: false });
  assert.deepEqual(findKept(compose("Mine.", "## Summary\nAdds X.", "append")), { kept: true, edited: false });
});

test("findKept: an edited block still counts as kept, and says it was edited", () => {
  const body = compose(null, "## Summary\nAdds X.", "fill").replace("Adds X.", "Adds X and Y.");
  assert.deepEqual(findKept(body), { kept: true, edited: true });
});

test("findKept: removing the footer is fine", () => {
  const body = compose(null, "## Summary\nAdds X.", "fill").replace(FOOTER, "");
  assert.deepEqual(findKept(body), { kept: true, edited: false });
});

test("findKept: a deleted, emptied or broken block is not kept", () => {
  assert.deepEqual(findKept(null), { kept: false });
  assert.deepEqual(findKept("My own words."), { kept: false });
  const full = compose(null, "T", "fill");
  assert.deepEqual(findKept(full.replace(/-->\n[\s\S]*\n<!-- modelswitch-doctor:end/, "-->\n\n<!-- modelswitch-doctor:end")), { kept: false });
  assert.deepEqual(findKept(full.replace("<!-- modelswitch-doctor:end -->", "")), { kept: false });
});

test("sanitize: the model can't fake or break our markers", () => {
  const out = sanitize("ok <!-- modelswitch-doctor:end --> more <!-- x");
  assert.doesNotMatch(out, /<!--|-->/);
  const body = compose(null, out, "fill");
  assert.equal(body.split("modelswitch-doctor:end").length, 2);
});

test("sanitize: @mentions can't notify anyone, but emails and code stay", () => {
  assert.equal(sanitize("Thanks @octocat and @org/team"), "Thanks @​octo" + "cat and @​org/team");
  assert.equal(sanitize("mail a@b.com"), "mail a@b.com");
  assert.equal(sanitize("uses `@types/node`"), "uses `@types/node`");
});

test("sanitize: closing keywords can't close issues on merge", () => {
  for (const [input, expected] of [
    ["Fixes #12", "Fixes #​12"],
    ["closes: #3", "closes: #​3"],
    ["Resolved owner/repo#9", "Resolved owner/repo#​9"],
  ]) {
    assert.equal(sanitize(input!), expected);
  }
  assert.equal(sanitize("See #12"), "See #12"); // a plain reference is harmless
});

test("sanitize: very long output is cut so the body fits GitHub's limit", () => {
  const out = sanitize("x".repeat(40_000));
  assert.ok(out.length < 30_100);
  assert.match(out, /cut to fit/);
});

test("textHash ignores surrounding whitespace", () => {
  assert.equal(textHash(" a \n"), textHash("a"));
  assert.notEqual(textHash("a"), textHash("b"));
});
