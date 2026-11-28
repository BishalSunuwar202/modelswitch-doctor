// The commands that read Flagsmith (check, explain, rollout). cli.ts loads this module only for them,
// so `replay` never imports the Flagsmith client, the Claude SDK or dotenv.
import Anthropic from "@anthropic-ai/sdk";
import { FlagsmithAdmin } from "../shared/flagsmith-admin.js";
import { explain, explainRequest } from "./explain.js";
import type { LiveArgs } from "./args.js";
import { createInterface } from "node:readline/promises";
import { flagsmithRolloutApi } from "./flag.js";
import { formatReport } from "./format.js";
import { appendLog } from "./log.js";
import { runRollout } from "./rollout.js";
import { loadSnapshot, readSavedSnapshot, saveSnapshotIfMissing } from "./snapshot.js";
import { buildReport, type Report, type Snapshot } from "./verdict.js";

const log = (line: string) => console.error(line);

async function load(args: LiveArgs, admin: FlagsmithAdmin): Promise<{ snapshot: Snapshot; report: Report }> {
  const snapshot = await loadSnapshot(admin, args.env, args.id, { refresh: args.refresh, log });
  const saved = snapshot.experiment.experiment_rollout ? undefined : await readSavedSnapshot(args.env, args.id, log);
  return { snapshot, report: buildReport(snapshot, saved, { marginPoints: args.marginPoints }) };
}
const report = async (args: LiveArgs, admin: FlagsmithAdmin) => (await load(args, admin)).report;

async function rollout(args: LiveArgs, admin: FlagsmithAdmin): Promise<number> {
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

export async function runLive(args: LiveArgs): Promise<number> {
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
