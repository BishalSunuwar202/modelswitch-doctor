// Entry point for the GitHub Action (action.yml). Reads the pull_request event GitHub saved at
// GITHUB_EVENT_PATH, wires the real GitHub, Flagsmith and Claude clients into run(), and writes
// the outcome to the job summary. Keys come only from the environment and are never printed.
import { appendFile, readFile } from "node:fs/promises";
import Anthropic from "@anthropic-ai/sdk";
import { createFlagsmith, EVENTS, PR_MODEL_FLAG } from "../shared/flagsmith.js";
import { generateDescription } from "../shared/generate.js";
import { armFromFlagValue } from "../shared/models.js";
import { parseEvent } from "./event.js";
import { gitHubPulls } from "./github.js";
import { run, summary, type Deps, type Experiment, type Outcome } from "./run.js";

const env = (name: string) => process.env[name]?.trim() || undefined;

async function writeSummary(markdown: string): Promise<void> {
  console.log(markdown);
  const file = env("GITHUB_STEP_SUMMARY");
  if (file) await appendFile(file, markdown);
}

async function main(): Promise<Outcome> {
  if (env("GITHUB_EVENT_NAME") !== "pull_request") {
    return { kind: "skipped", reason: `this action runs on pull_request events (got "${env("GITHUB_EVENT_NAME") ?? "none"}")` };
  }
  const eventPath = env("GITHUB_EVENT_PATH");
  if (!eventPath) throw new Error("GITHUB_EVENT_PATH is not set: run this inside GitHub Actions.");
  const event = parseEvent(JSON.parse(await readFile(eventPath, "utf8")));

  const token = env("GITHUB_TOKEN");
  if (!token) throw new Error("GITHUB_TOKEN is not set. Pass github-token to the action.");
  const github = gitHubPulls({ apiUrl: env("GITHUB_API_URL") ?? "https://api.github.com", repo: event.repo, number: event.number, token });

  const dryRun = env("MODELSWITCH_DRY_RUN") === "true";
  const append = env("MODELSWITCH_APPEND") === "true";
  const anthropicKey = env("ANTHROPIC_API_KEY");
  const flagsmithKey = env("FLAGSMITH_SERVER_KEY");

  // Pull requests from forks get no secrets. That is GitHub keeping keys away from untrusted code,
  // not an error, so the run passes with a note.
  if (!dryRun && (!flagsmithKey || (!anthropicKey && event.action !== "closed"))) {
    return { kind: "skipped", reason: "the Flagsmith or Claude key is not available (pull requests from forks get no secrets)" };
  }

  const flagsmith = flagsmithKey && !dryRun ? createFlagsmith(flagsmithKey) : null;
  const anthropic = anthropicKey && !dryRun ? new Anthropic({ apiKey: anthropicKey }) : null;
  const experiment: Experiment = {
    async arm(identity) {
      const flag = await flagsmith!.getExperimentFlag(PR_MODEL_FLAG, identity);
      if (flag.isDefault) throw new Error(`Flag ${PR_MODEL_FLAG} was not found in this Flagsmith environment.`);
      return armFromFlagValue(flag.value);
    },
    trackCost: (identity, usd) => flagsmith!.trackEvent(EVENTS.cost, { identifier: identity, value: usd }),
    trackUsed: (identity) => flagsmith!.trackEvent(EVENTS.copied, { identifier: identity }),
  };
  const deps: Deps = {
    github,
    experiment,
    generate: (arm, diff) => generateDescription(anthropic!, arm, diff),
    append,
    dryRun,
  };

  try {
    return await run({ action: event.action, number: event.number, repoId: event.repoId, draft: event.draft, merged: event.merged }, deps);
  } finally {
    // Events are buffered; close() sends them before the process exits.
    await flagsmith?.close();
  }
}

try {
  await writeSummary(summary(await main()));
} catch (error) {
  // Only the error's name and message: never headers, bodies or the environment.
  const message = error instanceof Error ? `${error.name}: ${error.message}` : "unknown error";
  await writeSummary(`### PR Describer\n\nFailed: ${message}\n`);
  process.exitCode = 1;
}
