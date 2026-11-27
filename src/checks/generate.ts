// Runs the shared PR-description call once on a tiny sample diff and prints the output and cost.
// Run: npm run check:generate -- [haiku|opus]   (default haiku; opus costs about 100x more)
import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { generateDescription } from "../shared/generate.js";
import type { Arm } from "../shared/models.js";

const arm: Arm = process.argv[2] === "opus" ? "opus" : "haiku";

const sampleDiff = `diff --git a/src/math.ts b/src/math.ts
--- a/src/math.ts
+++ b/src/math.ts
@@ -1,3 +1,7 @@
 export function add(a: number, b: number) { return a + b; }
+
+export function clamp(n: number, min: number, max: number) {
+  return Math.min(Math.max(n, min), max);
+}`;

const result = await generateDescription(new Anthropic(), arm, sampleDiff);
console.log(result.text);
console.log("---");
console.log(`Model:  ${result.model}`);
console.log(`Tokens: ${result.inputTokens} in, ${result.outputTokens} out (stop: ${result.stopReason})`);
console.log(`Cost:   $${result.usd.toFixed(6)}`);
