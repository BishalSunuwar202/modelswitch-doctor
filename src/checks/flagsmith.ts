// H1 check: evaluate the pr_model flag for one identity and send one test event.
// Run: npm run check:flagsmith -- [identity] [--sim]
//   --sim uses the Simulation environment's key instead of Production's.
import { Flag } from "@flagsmith/nodejs";
import { requireEnv } from "../shared/env.js";
import { createFlagsmith, PR_MODEL_FLAG } from "../shared/flagsmith.js";

const args = process.argv.slice(2);
const useSim = args.includes("--sim");
const identity = args.find((arg) => !arg.startsWith("--")) ?? "setup_check_user";

const keyName = useSim ? "FLAGSMITH_SIM_SERVER_KEY" : "FLAGSMITH_SERVER_KEY";
const flagsmith = createFlagsmith(requireEnv(keyName));

try {
  const flag = await flagsmith.getExperimentFlag(PR_MODEL_FLAG, identity);

  console.log(`Environment: ${useSim ? "Simulation" : "Production"}`);
  console.log(`Identity:    ${identity}`);
  console.log(`Flag found:  ${!flag.isDefault}`);
  console.log(`Value:       ${String(flag.value)}`);
  if (flag instanceof Flag) {
    console.log(`Variant:     ${flag.variant ?? "(none)"}`);
    console.log(
      `Experiment:  ${flag.experiment ? `${flag.experiment.name} (in experiment: ${flag.experiment.inExperiment})` : "(none running)"}`,
    );
  }

  flagsmith.trackEvent("setup_check", { identifier: identity });
  console.log("Sent a 'setup_check' event. It needs a connected warehouse to show up in Flagsmith.");
} finally {
  // Sends the buffered exposure and event before the script exits.
  await flagsmith.close();
}
