// Experiment Doctor: npm run doctor -- <check|explain|rollout> <experimentId> [options]
// Exit codes: 0 = ran (for check, the verdict is data, never an exit code), 1 = refused or failed, 2 = usage.
import Anthropic from "@anthropic-ai/sdk";
import { FlagsmithAdmin } from "../shared/flagsmith-admin.js";
import { explain, explainRequest } from "./explain.js";
import { parseDoctorArgs, UsageError, USAGE, type DoctorArgs } from "./args.js";
import { createInterface } from "node:readline/promises";
import { flagsmithRolloutApi } from "./flag.js";
import { formatReport } from "./format.js";
import { appendLog } from "./log.js";
import { runRollout } from "./rollout.js";
import { loadSnapshot, readSavedSnapshot, saveSnapshotIfMissing } from "./snapshot.js";
import { buildReport, type Report, type Snapshot } from "./verdict.js";

const log = (line: string) => console.error(line);

async function load(args: DoctorArgs, admin: FlagsmithAdmin): Promise<{ snapshot: Snapshot; report: Report }> {
  const snapshot = await loadSnapshot(admin, args.env, args.id, { refresh: args.refresh, log });
  const saved = snapshot.experiment.experiment_rollout ? undefined : await readSavedSnapshot(args.env, args.id, log);
  return { snapshot, report: buildReport(snapshot, saved) };
}
const report = async (args: DoctorArgs, admin: FlagsmithAdmin) => (await load(args, admin)).report;

async function rollout(args: DoctorArgs, admin: FlagsmithAdmin): Promise<number> {
  const { snapshot, report: r } = await load(args, admin);
  const variant = r.arms.variants[0];
  const rl = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : null;
  try {
    return await runRollout(
      { report: r, env: args.env, id: args.id, dryRun: args.dryRun, override: args.override, rollback: args.rollback },
      {
        api: flagsmithRolloutApi(admin, {
          experimentId: args.id,
          featureId: r.feature.id,
          optionId: r.feature.options.find((o) => o.key === variant)?.id,
          saveSnapshot: () => saveSnapshotIfMissing(args.env, args.id, snapshot),
        }),
        prompt: { isTTY: rl !== null, ask: (q) => rl!.question(q) },
        log: (row) => appendLog(row),
        out: (line) => console.log(line),
      },
    );
  } finally {
    rl?.close();
  }
}

async function main(argv: string[]): Promise<number> {
  let args: DoctorArgs;
  try {
    args = parseDoctorArgs(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`${err.message}\n\n${USAGE}`);
      return 2;
    }
    throw err;
  }

  const admin = new FlagsmithAdmin(args.env);
  switch (args.command) {
    case "check": {
      const r = await report(args, admin);
      console.log(args.json ? JSON.stringify(r, null, 2) : formatReport(r));
      return 0;
    }
    case "explain": {
      const r = await report(args, admin);
      if (args.json) {
        // Free preview: exactly what would be sent, no Claude call.
        console.log(explainRequest(r).messages[0]!.content);
        return 0;
      }
      const e = await explain(new Anthropic(), r);
      console.log(e.text);
      console.error(`\n${e.model}: ${e.inputTokens} in, ${e.outputTokens} out, $${e.usd.toFixed(4)}`);
      return e.ok ? 0 : 1;
    }
    case "rollout":
      return rollout(args, admin);
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  // Flagsmith's own error text never echoes the API key; nothing else here touches secrets.
  console.error(`doctor failed: ${(err as Error).message}`);
  process.exitCode = 1;
}
