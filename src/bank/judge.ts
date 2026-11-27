// Blind judge for the generation bank. Each description is scored in its own call, and the judge is
// never told which model wrote it. Sonnet 5.5 wrote neither arm's output.
import type Anthropic from "@anthropic-ai/sdk";
import { costUsd } from "../shared/pricing.js";
import type { JudgeResult } from "./store.js";

export const JUDGE_MODEL = "claude-sonnet-5-5";

const SYSTEM_PROMPT = `You review pull request descriptions that were written from a git diff. You get the diff and one candidate description.

Judge it as a busy developer opening their own pull request would: would they paste this into the PR as-is?

First check accuracy against the diff. Any claim the diff doesn't support, such as an invented motivation, test results, numbers or files, is a serious flaw. Then check that it covers the meaningful changes and that the testing steps are usable.

Don't reward length; score whether a developer would paste this into their PR as-is.

Score:
5 = paste as-is
4 = paste after a trivial tweak
3 = useful but needs real edits
2 = mostly rewrite
1 = wrong or misleading

copy_probability is your estimate, from 0 to 1, that a developer pastes it unchanged.
reason is one sentence naming the main thing that decided the score.`;

// Structured outputs enforce the shape and the score enum, not number ranges, so
// copy_probability's 0-1 range is checked in code below.
const SCHEMA = {
  type: "object",
  properties: {
    reason: { type: "string" },
    score: { type: "integer", enum: [1, 2, 3, 4, 5] },
    copy_probability: { type: "number" },
  },
  required: ["reason", "score", "copy_probability"],
  additionalProperties: false,
};

export interface JudgeCall {
  result: JudgeResult | null; // null when the output can't be trusted; see failure
  usd: number; // paid either way
  failure: string | null;
}

export async function judgeDescription(client: Anthropic, diff: string, description: string): Promise<JudgeCall> {
  const response = await client.messages.create({
    model: JUDGE_MODEL,
    max_tokens: 2000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: `<diff>\n${diff}\n</diff>\n\n<description>\n${description}\n</description>`,
      },
    ],
  });

  const usd = costUsd(JUDGE_MODEL, response.usage);
  const fail = (failure: string): JudgeCall => ({ result: null, usd, failure });

  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") {
    return fail(`judge stop_reason ${response.stop_reason}`);
  }

  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail("judge returned invalid JSON");
  }

  const { score, copy_probability: copyProbability, reason } = parsed as Record<string, unknown>;
  if (typeof score !== "number" || !Number.isInteger(score) || score < 1 || score > 5) {
    return fail("judge score out of range");
  }
  if (typeof copyProbability !== "number" || !(copyProbability >= 0 && copyProbability <= 1)) {
    return fail("judge copy_probability out of range");
  }
  if (typeof reason !== "string") return fail("judge reason missing");

  return {
    usd,
    failure: null,
    result: {
      score,
      copyProbability,
      reason,
      usd,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    },
  };
}
