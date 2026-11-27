// H1 check: one Haiku call to prove the API key works. Costs a fraction of a cent.
// Run: npm run check:claude
import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { ARMS } from "../shared/models.js";
import { costUsd } from "../shared/pricing.js";

const client = new Anthropic();
const model = ARMS.haiku;

try {
  const response = await client.messages.create({
    model,
    max_tokens: 4000,
    output_config: { effort: "low" },
    messages: [{ role: "user", content: "Reply with one short sentence confirming you received this." }],
  });

  if (response.stop_reason === "refusal") {
    console.error("The model declined the request:", response.stop_details?.explanation);
    process.exit(1);
  }

  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");

  console.log(`Model:  ${response.model}`);
  console.log(`Reply:  ${text}`);
  console.log(`Tokens: ${response.usage.input_tokens} in, ${response.usage.output_tokens} out`);
  console.log(`Cost:   $${costUsd(model, response.usage).toFixed(6)}`);
} catch (error) {
  if (error instanceof Anthropic.AuthenticationError) {
    console.error("The API key was rejected. Check ANTHROPIC_API_KEY in .env.");
  } else if (error instanceof Anthropic.PermissionDeniedError) {
    console.error("The key can't use this model. Check the account has credit.");
  } else if (error instanceof Anthropic.APIError) {
    console.error(`Claude API error ${error.status}: ${error.message}`);
  } else {
    throw error;
  }
  process.exit(1);
}
