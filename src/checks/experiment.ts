// Read-only look at an experiment through the Management API. Prints detail, exposures and results
// as JSON, and saves them to data/snapshots/ when --save is given.
// Run: npm run check:experiment -- <id> [--sim | --prod | --dev] [--refresh] [--save]
//   --refresh asks Flagsmith to recompute exposures and results first (waits 20 s).
import { mkdir, writeFile } from "node:fs/promises";
import type { FlagsmithEnv } from "../shared/flagsmith.js";
import { FlagsmithAdmin } from "../shared/flagsmith-admin.js";

const args = process.argv.slice(2);
const id = Number(args.find((a) => !a.startsWith("--")));
if (!Number.isInteger(id) || id < 1) {
  console.error("Usage: npm run check:experiment -- <id> [--sim|--prod|--dev] [--refresh] [--save]");
  process.exit(1);
}
const env: FlagsmithEnv = args.includes("--prod") ? "production" : args.includes("--dev") ? "development" : "simulation";
const admin = new FlagsmithAdmin(env);

if (args.includes("--refresh")) {
  await admin.refreshExposures(id);
  await admin.refreshResults(id);
  console.error("Refresh requested; waiting 20 s for Flagsmith to compute.");
  await new Promise((resolve) => setTimeout(resolve, 20_000));
}

const snapshot = {
  env,
  takenAt: new Date().toISOString(),
  experiment: await admin.getExperiment(id),
  exposures: await admin.getExposures(id),
  results: await admin.getResults(id),
};
console.log(JSON.stringify(snapshot, null, 2));

if (args.includes("--save")) {
  await mkdir("data/snapshots", { recursive: true });
  const file = `data/snapshots/${env}-experiment-${id}.json`;
  await writeFile(file, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.error(`Saved ${file}`);
}
