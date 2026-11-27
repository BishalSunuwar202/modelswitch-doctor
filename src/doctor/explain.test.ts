import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { buildReport, type Snapshot } from "./verdict.js";
import { explain, explainRequest, matchesVerdict, EXPLAIN_MODEL } from "./explain.js";

const report = buildReport(
  JSON.parse(readFileSync(new URL("../../data/snapshots/simulation-experiment-1412.json", import.meta.url), "utf8")) as Snapshot,
);

// A stand-in client that records the request and returns a canned reply.
function fakeClient(text: string, stop_reason = "end_turn") {
  const calls: unknown[] = [];
  const client = {
    messages: {
      create: async (params: unknown) => {
        calls.push(params);
        return {
          model: EXPLAIN_MODEL,
          stop_reason,
          stop_details: null,
          content: [{ type: "text", text }],
          usage: { input_tokens: 2000, output_tokens: 500 },
        };
      },
    },
  } as unknown as Anthropic;
  return { client, calls };
}

test("explain uses Opus 5.5 and sends the check report, not raw API output", () => {
  const req = explainRequest(report);
  assert.equal(req.model, "claude-opus-5-5");
  const content = req.messages[0]!.content as string;
  const sent = JSON.parse(content.replace(/^<check_report>\n/, "").replace(/\n<\/check_report>$/, ""));
  assert.equal(sent.verdict, "KEEP_CONTROL");
  assert.equal(sent.results, undefined);
  assert.match(String(req.system), /never contradict/i);
});

test("verdict guard: accepts a first line that states the verdict", () => {
  assert.equal(matchesVerdict("Verdict: KEEP_CONTROL\n\nWe tested…", "KEEP_CONTROL"), true);
  assert.equal(matchesVerdict("**Verdict: KEEP_CONTROL**\nmore", "KEEP_CONTROL"), true);
});

test("verdict guard: rejects a different or missing verdict", () => {
  assert.equal(matchesVerdict("Verdict: SHIP_VARIANT\n…", "KEEP_CONTROL"), false);
  assert.equal(matchesVerdict("We tested Haiku.\nVerdict: KEEP_CONTROL", "KEEP_CONTROL"), false);
  assert.equal(matchesVerdict("", "KEEP_CONTROL"), false);
});

test("verdict guard: rejects text that names another verdict later on", () => {
  assert.equal(matchesVerdict("Verdict: KEEP_CONTROL\nActually SHIP_VARIANT is better.", "KEEP_CONTROL"), false);
});

test("explain returns the text and its cost", async () => {
  const { client, calls } = fakeClient("Verdict: KEEP_CONTROL\n\nHaiku is cheaper but copies less.");
  const r = await explain(client, report);
  assert.equal(calls.length, 1);
  assert.equal(r.ok, true);
  assert.match(r.text, /Haiku is cheaper/);
  assert.equal(r.usd, (2000 * 4 + 500 * 20) / 1_000_000);
});

test("explain withholds text that contradicts the verdict", async () => {
  const { client } = fakeClient("Verdict: SHIP_VARIANT\n\nShip it.");
  const r = await explain(client, report);
  assert.equal(r.ok, false);
  assert.doesNotMatch(r.text, /Ship it/);
  assert.match(r.text, /KEEP_CONTROL/);
});

test("explain reports a refusal instead of printing nothing", async () => {
  const { client } = fakeClient("", "refusal");
  const r = await explain(client, report);
  assert.equal(r.ok, false);
  assert.match(r.text, /declined/);
});
