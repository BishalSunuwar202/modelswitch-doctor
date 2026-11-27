import type Anthropic from "@anthropic-ai/sdk";

// Claude API list prices in USD per 1M tokens (checked 2026-11-27).
// Thinking tokens are billed as output tokens.
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  // Haiku's price is for prompts up to 100K tokens; the app's diff size limit keeps us under that.
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

export function costUsd(model: string, usage: Anthropic.Usage): number {
  const price = PRICES[model];
  if (!price) {
    throw new Error(`No price listed for ${model}. Add it to src/shared/pricing.ts.`);
  }
  return (usage.input_tokens * price.input + usage.output_tokens * price.output) / 1_000_000;
}
