import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type { Flagsmith } from "@flagsmith/nodejs";
import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import { EVENTS, PR_MODEL_FLAG } from "../shared/flagsmith.js";
import { generateDescription, MAX_DIFF_CHARS, RefusalError } from "../shared/generate.js";
import { armFromFlagValue } from "../shared/models.js";
import type { AppConfig } from "./config.js";
import { GenerationLog, RateLimiter, SpendTracker } from "./limits.js";
import { parseGenerateBody, parseTrackBody } from "./validate.js";

interface Deps {
  flagsmith: Flagsmith;
  anthropic: Anthropic;
  config: AppConfig;
}

const TRY_AGAIN = "Try again in a moment.";

function fail(res: Response, status: number, error: string): void {
  res.status(status).json({ error });
}

// Logs what went wrong without request headers, bodies or upstream response bodies.
function logError(where: string, error: unknown): void {
  if (error instanceof Anthropic.APIError) {
    console.error(`${where}: Claude API error ${error.status ?? "(no status)"} ${error.name}`);
  } else if (error instanceof Error) {
    console.error(`${where}: ${error.name}: ${error.message}`);
  } else {
    console.error(`${where}: unknown error`);
  }
}

function clientKey(req: Request): string {
  return req.ip ?? "unknown";
}

export function apiRouter({ flagsmith, anthropic, config }: Deps): express.Router {
  const router = express.Router();
  const generateLimit = new RateLimiter(config.generateLimitPerHour);
  const trackLimit = new RateLimiter(config.trackLimitPerHour);
  const spend = new SpendTracker(config.spendCapUsd);
  const generations = new GenerationLog();

  router.get("/config", (_req, res) => {
    res.json({ maxDiffChars: MAX_DIFF_CHARS });
  });

  router.post("/generate", async (req, res) => {
    const parsed = parseGenerateBody(req.body);
    if (!parsed.ok) return fail(res, 400, parsed.message);
    const { diff, identity } = parsed.value;

    if (spend.reached) return fail(res, 503, "demo limit reached");

    const wait = generateLimit.take(clientKey(req));
    if (wait) {
      res.set("Retry-After", String(wait));
      return fail(res, 429, "You've reached the hourly limit. Try again later.");
    }

    // Records the exposure. If Flagsmith can't tell us the arm, don't generate: every generation
    // must have an exposure behind it, or the experiment's numbers are off.
    let arm;
    try {
      const flag = await flagsmith.getExperimentFlag(PR_MODEL_FLAG, identity);
      if (flag.isDefault) throw new Error(`Flag ${PR_MODEL_FLAG} was not found in this environment.`);
      arm = armFromFlagValue(flag.value);
    } catch (error) {
      logError("generate: flagsmith", error);
      return fail(res, 503, TRY_AGAIN);
    }

    const started = Date.now();
    let generation;
    try {
      generation = await generateDescription(anthropic, arm, diff);
    } catch (error) {
      logError("generate: claude", error);
      if (error instanceof RefusalError) {
        // TODO: RefusalError carries no usage, so a refusal's tokens never reach the spend cap or the cost event.
        return fail(res, 422, "Claude couldn't write a description for this diff.");
      }
      if (error instanceof Anthropic.APIError) return fail(res, 502, `Generation failed. ${TRY_AGAIN}`);
      throw error;
    }

    spend.add(generation.usd);
    flagsmith.trackEvent(EVENTS.cost, { identifier: identity, value: generation.usd });

    const generationId = randomUUID();
    generations.record(generationId, identity);
    console.log(
      `generate id=${generationId} arm=${arm} usd=${generation.usd.toFixed(6)} ms=${Date.now() - started} ` +
        `stop=${generation.stopReason} spent=${spend.spent.toFixed(4)}/${config.spendCapUsd}`,
    );

    // The arm and model stay on the server: showing them would bias whether people copy.
    res.json({ text: generation.text, generationId });
  });

  router.post("/track", (req, res) => {
    const parsed = parseTrackBody(req.body);
    if (!parsed.ok) return fail(res, 400, parsed.message);

    if (trackLimit.take(clientKey(req))) return fail(res, 429, "Too many requests. Try again later.");

    const { identity, generationId } = parsed.value;
    // Always 204, so the response never reveals whether a generationId exists.
    if (generations.claim(generationId, identity)) {
      flagsmith.trackEvent(EVENTS.copied, { identifier: identity });
      console.log(`copied id=${generationId}`);
    }
    res.status(204).end();
  });

  router.use((_req, res) => fail(res, 404, "Not found."));

  return router;
}

// Replaces Express's default handler, which prints stack traces outside production.
export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  const status = typeof error?.status === "number" ? error.status : 500;
  if (status === 413) return fail(res, 413, "Diff is too long.");
  if (status === 400 && error?.type === "entity.parse.failed") return fail(res, 400, "Send valid JSON.");
  if (status >= 400 && status < 500) return fail(res, status, "Bad request.");
  logError("unhandled", error);
  fail(res, 500, `Something went wrong. ${TRY_AGAIN}`);
};
