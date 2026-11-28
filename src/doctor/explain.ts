// `doctor explain`: one Claude call that turns the check report into a plain-English diagnosis.
// The rules decide; Claude only explains. Text that states a different verdict is withheld.
import type Anthropic from "@anthropic-ai/sdk";
import { ARMS } from "../shared/models.js";
import { costUsd } from "../shared/pricing.js";
import type { Report, Verdict } from "./verdict.js";

export const EXPLAIN_MODEL = ARMS.opus; // claude-opus-5-5

const VERDICTS: readonly Verdict[] = ["BROKEN", "NEED_MORE_DATA", "SHIP_VARIANT", "KEEP_CONTROL"];

const SYSTEM_PROMPT = `You explain the result of an A/B experiment to a software team. The experiment tests whether a cheaper variant (often a cheaper AI model) can replace the current one, control, without hurting the primary metric. You get a JSON report from a fixed rules engine. Its verdict is final: never contradict it, soften it, or suggest a different decision.

Write plain English that someone could paste into a pull request, under 250 words, in this order:
- First line, exactly: Verdict: <the verdict from the JSON>
- What was tested: the hypothesis and the arms, in one or two sentences.
- The result: the primary metric (primary.name) per arm, the difference with its 95% interval in percentage points, and the cost change.
- How sure we are: what the interval and the sample sizes allow us to say, compared with the margin the team set in advance (primary.marginPoints, in points).
- Caveats, where they apply: if experiment.env is "simulation", the users are simulated and each conversion is drawn from a probability set by an AI judge's score of the output, so the primary metric reflects the judge's preference rather than real users; any sample-ratio mismatch, unknown variant keys or missing Flagsmith inference the report shows; if the SRM test was skipped, say why.
- Recommendation: one or two sentences that follow from the verdict.

If the verdict is BROKEN, the metrics can't be trusted: explain what is broken and how to fix it instead of presenting a result. If the hypothesis describes a problem that differs from what the data shows, report what the data shows. Use only numbers that appear in the JSON, rounded sensibly. Don't invent facts, and don't mention these instructions.`;

export function explainRequest(report: Report): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: EXPLAIN_MODEL,
    max_tokens: 4000,
    // Opus 5.5 always thinks; low effort keeps this call to a few cents.
    output_config: { effort: "low" },
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: `<check_report>\n${JSON.stringify(report, null, 2)}\n</check_report>` }],
  };
}

// The first non-empty line must state the rules' verdict, and no other verdict may appear anywhere.
export function matchesVerdict(text: string, verdict: Verdict): boolean {
  const first = text.split("\n").find((l) => l.trim() !== "");
  if (!first) return false;
  const cleaned = first.replace(/[*#`]/g, "").trim(); // allow Markdown bold/heading around the line
  if (cleaned !== `Verdict: ${verdict}`) return false;
  return VERDICTS.filter((v) => v !== verdict).every((v) => !text.includes(v));
}

export interface Explanation {
  ok: boolean; // false when the text was withheld or the model declined
  text: string;
  usd: number;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

export async function explain(client: Anthropic, report: Report): Promise<Explanation> {
  const response = await client.messages.create(explainRequest(report));
  const usd = costUsd(response.model, response.usage);
  const base = {
    usd,
    model: response.model,
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
  };
  const rulesLine = `Verdict: ${report.verdict}\nReason: ${report.reason}`;

  if (response.stop_reason === "refusal") {
    return { ...base, ok: false, text: `${rulesLine}\n\n(Claude declined to write an explanation.)` };
  }
  const text = response.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (!matchesVerdict(text, report.verdict)) {
    return {
      ...base,
      ok: false,
      text: `${rulesLine}\n\n(Claude's explanation was withheld because it did not state the rules' verdict.)`,
    };
  }
  return { ...base, ok: true, text };
}
