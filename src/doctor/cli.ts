// Experiment Doctor: npm run doctor -- <check|explain|rollout> <experimentId> [options]
//                    npm run doctor -- replay <snapshot.json> [--json]
// Exit codes: 0 = ran (for check, the verdict is data, never an exit code), 1 = refused or failed, 2 = usage.
// replay is offline: this file imports nothing that reads keys or the network, and the live
// commands' module (Flagsmith client, Claude SDK, dotenv) is loaded only when one of them runs.
import { parseDoctorArgs, UsageError, USAGE, type DoctorArgs, type ReplayArgs } from "./args.js";
import { formatReplay, readSnapshotFile, ReplayError, replayJson } from "./replay.js";

async function replay(args: ReplayArgs): Promise<number> {
  try {
    const snapshot = await readSnapshotFile(args.file);
    console.log(
      args.json ? JSON.stringify(replayJson(args.file, snapshot, args.marginPoints), null, 2) : formatReplay(args.file, snapshot, args.marginPoints),
    );
    return 0;
  } catch (err) {
    if (err instanceof ReplayError) {
      console.error(`doctor replay: ${err.message}`);
      return 1;
    }
    throw err;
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
  if (args.command === "replay") return replay(args);
  const { runLive } = await import("./live.js");
  return runLive(args);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  // Flagsmith's own error text never echoes the API key; nothing else here touches secrets.
  console.error(`doctor failed: ${(err as Error).message}`);
  process.exitCode = 1;
}
