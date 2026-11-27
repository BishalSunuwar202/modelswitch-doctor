// The one Claude call that writes a PR description. The web app (/api/generate) and the
// generation bank both use this, so the bank's outputs and costs match what real users get.
// Changing the prompt or settings here changes the experiment: do it before data collection, not during.
import Anthropic from "@anthropic-ai/sdk";
import { ARMS, type Arm } from "./models.js";
import { costUsd } from "./pricing.js";

// Diffs longer than this are rejected (not truncated), so every arm sees the full change.
export const MAX_DIFF_CHARS = 20_000;

const SYSTEM_PROMPT = `You write pull request descriptions from a git diff. A developer will paste your output straight into their pull request, so it must be accurate and ready to use as-is.

Write in GitHub Markdown with these sections:

## Summary
One to three sentences: what the change does and, if the diff makes it clear, why.

## Changes
A short bulleted list of the meaningful changes, grouped by area when that helps. Name files, functions or endpoints where useful. Skip trivial noise such as formatting or lockfile churn unless it is the point of the change.

## How to test
Concrete steps a reviewer can follow, based on what the diff touches.

Add a "## Notes" section only when there is something a reviewer must know, such as a breaking change, a migration, a new environment variable or a risky edge case.

Describe only what the diff shows. Do not invent ticket numbers, test results, benchmarks or motivations that are not visible in the diff. If the reason for a change is not clear, describe what changed without guessing why. Keep it concise: most descriptions fit in under 250 words. Output only the description, with no preamble.`;

export interface Generation {
  arm: Arm;
  model: string;
  text: string;
  usd: number;
  inputTokens: number;
  outputTokens: number;
  stopReason: string | null;
}

export class DiffTooLargeError extends Error {
  constructor(length: number) {
    super(`Diff is ${length} characters; the limit is ${MAX_DIFF_CHARS}.`);
    this.name = "DiffTooLargeError";
  }
}

export class RefusalError extends Error {
  constructor(explanation: string | null | undefined) {
    super(`The model declined to write a description${explanation ? `: ${explanation}` : "."}`);
    this.name = "RefusalError";
  }
}

export async function generateDescription(client: Anthropic, arm: Arm, diff: string): Promise<Generation> {
  if (diff.length > MAX_DIFF_CHARS) {
    throw new DiffTooLargeError(diff.length);
  }

  const model = ARMS[arm];
  // Both arms use identical settings; only the model differs. Opus 5.5 always thinks, so effort
  // (not a thinking toggle) keeps it cheap. Thinking tokens are billed as output tokens, and
  // costUsd counts them because they are included in usage.output_tokens.
  const response = await client.messages.create({
    model,
    max_tokens: 4000,
    output_config: { effort: "low" },
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: `<diff>\n${diff}\n</diff>` }],
  });

  if (response.stop_reason === "refusal") {
    throw new RefusalError(response.stop_details?.explanation);
  }

  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("")
    .trim();

  return {
    arm,
    model,
    text,
    usd: costUsd(model, response.usage),
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
    stopReason: response.stop_reason,
  };
}
