// Builds data/bank.json: both arms' real outputs and costs for every collected diff, plus a blind
// judge score for each output. Spends real money.
// Run: npm run bank:run -- [--limit N] [--max-usd X]   (X defaults to and is capped at 2.50)
//
// Money safety:
// - The budget counts everything bank.json has ever spent (spentUsd), so resuming never resets it.
// - Before each diff it stops if the spend plus a reserve (twice the costliest diff so far) would
//   pass --max-usd.
// - bank.json is written after every diff, and after a failed call, so a crash never re-spends
//   more than the one diff that was in progress.
import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { readFile } from "node:fs/promises";
import { generateDescription, RefusalError } from "../shared/generate.js";
import type { Arm } from "../shared/models.js";
import { parseBankArgs } from "./args.js";
import { JUDGE_MODEL, judgeDescription } from "./judge.js";
import { type ArmResult, type Bank, type BankEntry, diffPath, readBank, readIndex, writeBank } from "./store.js";

const ARM_ORDER: Arm[] = ["opus", "haiku"];
// Reserve for the first diff, before any real cost is known. About 4x the expected cost.
const FIRST_DIFF_RESERVE_USD = 0.15;

let args;
try {
  args = parseBankArgs(process.argv.slice(2));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const client = new Anthropic();
const bank = await readBank(JUDGE_MODEL);
const done = new Set([...bank.entries.map((e) => e.id), ...bank.skipped.map((s) => s.id)]);
const todo = (await readIndex()).filter((d) => !done.has(d.id)).slice(0, args.limit);

const usd = (n: number) => `$${n.toFixed(4)}`;
let costliestDiff = Math.max(0, ...bank.entries.map(entryCost));
let spentThisRun = 0;

console.log(`Bank has ${bank.entries.length} entries and has spent ${usd(bank.spentUsd)}. ${todo.length} diffs to do; budget ${usd(args.maxUsd)}.`);

function entryCost(entry: BankEntry): number {
  return ARM_ORDER.reduce((sum, arm) => sum + entry.arms[arm].usd + (entry.arms[arm].judge?.usd ?? 0), 0);
}

function pay(amount: number, label: string): void {
  bank.spentUsd += amount;
  spentThisRun += amount;
  console.log(`    ${label.padEnd(14)} ${usd(amount)}   total ${usd(bank.spentUsd)}`);
}

let stoppedForBudget = false;
for (const [i, source] of todo.entries()) {
  const reserve = 2 * (costliestDiff || FIRST_DIFF_RESERVE_USD);
  if (bank.spentUsd + reserve > args.maxUsd) {
    console.log(`Stopping: ${usd(bank.spentUsd)} spent + ${usd(reserve)} reserve would pass ${usd(args.maxUsd)}.`);
    stoppedForBudget = true;
    break;
  }

  console.log(`[${i + 1}/${todo.length}] ${source.id} (${source.chars} chars)`);
  const diff = await readFile(diffPath(source.id), "utf8");
  const before = bank.spentUsd;

  try {
    const arms = {} as Record<Arm, ArmResult>;
    for (const arm of ARM_ORDER) {
      const generation = await generateDescription(client, arm, diff);
      pay(generation.usd, `${arm} write`);
      arms[arm] = {
        model: generation.model,
        text: generation.text,
        usd: generation.usd,
        inputTokens: generation.inputTokens,
        outputTokens: generation.outputTokens,
        stopReason: generation.stopReason,
        judge: null,
      };
    }
    for (const arm of ARM_ORDER) {
      const verdict = await judgeDescription(client, diff, arms[arm].text);
      pay(verdict.usd, `${arm} judge`);
      arms[arm].judge = verdict.result;
      if (verdict.failure) console.log(`    ! ${arm}: ${verdict.failure}; judge set to null`);
      else console.log(`    ${arm}: score ${verdict.result!.score}, copy ${verdict.result!.copyProbability}`);
    }
    bank.entries.push({ id: source.id, source, diffChars: diff.length, arms });
  } catch (error) {
    if (error instanceof RefusalError) {
      // A refused generation has no usable output for that arm, so the diff is left out.
      console.log(`    ! skipped: ${error.message}`);
      bank.skipped.push({ id: source.id, reason: "generation refused" });
    } else {
      // Unexpected (network, rate limit after retries, bad request): record what was spent, stop.
      await writeBank(bank);
      console.error(`Stopped on ${source.id}: ${error instanceof Error ? error.name : "error"}. Spend so far is saved; re-run to resume.`);
      throw error;
    }
  }

  costliestDiff = Math.max(costliestDiff, bank.spentUsd - before);
  await writeBank(bank);
}

printSummary(bank);

function printSummary(bank: Bank): void {
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
  console.log("---");
  console.log(`Entries: ${bank.entries.length}, skipped: ${bank.skipped.length}. Spent this run ${usd(spentThisRun)}, total ${usd(bank.spentUsd)}.`);
  if (stoppedForBudget) console.log("Stopped early for the budget; raise --max-usd (up to 2.50) and re-run to continue.");
  if (bank.entries.length === 0) return;

  const meanCost: Record<string, number> = {};
  for (const arm of ARM_ORDER) {
    const judged = bank.entries.map((e) => e.arms[arm].judge).filter((j) => j !== null);
    meanCost[arm] = mean(bank.entries.map((e) => e.arms[arm].usd));
    console.log(
      `${arm.padEnd(6)} mean cost ${usd(meanCost[arm]!)}  mean score ${mean(judged.map((j) => j.score)).toFixed(2)}  ` +
        `mean copy p ${mean(judged.map((j) => j.copyProbability)).toFixed(3)}  (judged ${judged.length}/${bank.entries.length})`,
    );
  }
  console.log(`Cost reduction haiku vs opus: ${((1 - meanCost.haiku! / meanCost.opus!) * 100).toFixed(1)}%`);
  console.log(`Judge spend: ${usd(bank.entries.reduce((s, e) => s + ARM_ORDER.reduce((t, a) => t + (e.arms[a].judge?.usd ?? 0), 0), 0))}`);
}
