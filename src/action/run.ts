// The PR Describer as a GitHub Action: the same experiment as the web app, from real pull requests.
//   opened / reopened / ready_for_review → Flagsmith picks the arm (an exposure), Claude writes the
//     description, its cost is tracked, and it goes into the PR body.
//   closed and merged → if our description is still in the body, that is the success event
//     (EVENTS.copied: "the description was used"), so the Doctor reads it with no changes.
// GitHub, Flagsmith and Claude come in as interfaces, so tests run without any of them.
import { MAX_DIFF_CHARS, RefusalError } from "../shared/generate.js";
import type { Arm } from "../shared/models.js";
import { compose, findKept, plan, prIdentity, sanitize } from "./body.js";
import { dropNoise } from "./diff.js";

export interface PullEvent {
  action: string;
  number: number;
  repoId: number;
  draft: boolean;
  merged: boolean;
}

export interface GitHubPulls {
  body(): Promise<string | null>; // read fresh each time: the author may edit while we work
  diff(): Promise<string>;
  setBody(body: string): Promise<void>;
}

export interface Experiment {
  arm(identity: string): Promise<Arm>; // records the exposure
  trackCost(identity: string, usd: number): void;
  trackUsed(identity: string): void;
}

export type Generate = (arm: Arm, diff: string) => Promise<{ text: string; usd: number }>;

export interface Deps {
  github: GitHubPulls;
  experiment: Experiment;
  generate: Generate;
  append: boolean;
  dryRun: boolean;
}

export type Outcome =
  | { kind: "described"; identity: string; usd: number; chars: number; dropped: string[] }
  | { kind: "would-describe"; identity: string; diffChars: number; dropped: string[] }
  | { kind: "used"; identity: string; edited: boolean }
  | { kind: "skipped"; reason: string };

const DESCRIBE_ACTIONS = new Set(["opened", "reopened", "ready_for_review"]);

export async function run(event: PullEvent, deps: Deps): Promise<Outcome> {
  const identity = prIdentity(event.repoId, event.number);

  if (event.action === "closed") {
    if (!event.merged) return { kind: "skipped", reason: "closed without merging: nothing to record" };
    const found = findKept(await deps.github.body());
    if (!found.kept) return { kind: "skipped", reason: "merged without a description from the action: nothing to record" };
    if (!deps.dryRun) deps.experiment.trackUsed(identity);
    return { kind: "used", identity, edited: found.edited };
  }

  if (!DESCRIBE_ACTIONS.has(event.action)) return { kind: "skipped", reason: `nothing to do on "${event.action}"` };
  if (event.draft) return { kind: "skipped", reason: "draft pull request: it is described when marked ready for review" };

  const first = plan(await deps.github.body(), { append: deps.append });
  if (first.action === "skip") return { kind: "skipped", reason: first.reason };

  // Every check that can skip runs before the exposure, so a skipped PR never counts in the experiment.
  let raw;
  try {
    raw = await deps.github.diff();
  } catch (error) {
    // GitHub answers 406 when a diff is too large for it to render (over about 300 files).
    if ((error as { status?: unknown }).status === 406) return { kind: "skipped", reason: "the diff is too large for GitHub to send" };
    throw error;
  }
  const { diff, dropped } = dropNoise(raw);
  if (diff.trim() === "") return { kind: "skipped", reason: "the diff is empty once lockfiles are left out" };
  if (diff.length > MAX_DIFF_CHARS) {
    return { kind: "skipped", reason: `the diff is ${diff.length.toLocaleString("en-US")} characters; the limit is ${MAX_DIFF_CHARS.toLocaleString("en-US")}` };
  }
  if (deps.dryRun) return { kind: "would-describe", identity, diffChars: diff.length, dropped };

  const arm = await deps.experiment.arm(identity);
  let generation;
  try {
    generation = await deps.generate(arm, diff);
  } catch (error) {
    if (error instanceof RefusalError) return { kind: "skipped", reason: "Claude declined to describe this diff" };
    throw error;
  }
  deps.experiment.trackCost(identity, generation.usd);

  const text = sanitize(generation.text);
  if (text === "") return { kind: "skipped", reason: "Claude returned an empty description" };

  // Plan again on the current body, in case the author wrote one while Claude was working.
  const body = await deps.github.body();
  const second = plan(body, { append: deps.append });
  if (second.action === "skip") return { kind: "skipped", reason: `${second.reason} (written while the description was being generated)` };

  await deps.github.setBody(compose(body, text, second.action));
  return { kind: "described", identity, usd: generation.usd, chars: text.length, dropped };
}

// Markdown for the job summary. It never names the arm, the same as the web app: knowing the
// model could change whether people keep the description.
export function summary(outcome: Outcome): string {
  const lines = ["### PR Describer"];
  const droppedNote = (dropped: string[]) => (dropped.length ? [`Left out of the diff: ${dropped.map((p) => `\`${p}\``).join(", ")}.`] : []);
  switch (outcome.kind) {
    case "described":
      lines.push(`Wrote a ${outcome.chars}-character description into the pull request. Cost: $${outcome.usd.toFixed(6)}.`, ...droppedNote(outcome.dropped));
      break;
    case "would-describe":
      lines.push(`Dry run: would describe a ${outcome.diffChars}-character diff. Nothing was sent to Flagsmith or Claude, and the pull request was not changed.`, ...droppedNote(outcome.dropped));
      break;
    case "used":
      lines.push(`Merged with the action's description still in it${outcome.edited ? " (edited by the author)" : ""}. Recorded as used in Flagsmith.`);
      break;
    case "skipped":
      lines.push(`Skipped: ${outcome.reason}.`);
      break;
  }
  return `${lines.join("\n\n")}\n`;
}
