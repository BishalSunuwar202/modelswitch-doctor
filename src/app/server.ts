import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import express from "express";
import { createFlagsmith, flagsmithEnvFromProcess, flagsmithServerKey } from "../shared/flagsmith.js";
import { apiRouter, errorHandler } from "./api.js";
import { loadConfig } from "./config.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, "../../public");

const config = loadConfig();
const flagsmithEnv = flagsmithEnvFromProcess();
// One client each, shared by every request.
const flagsmith = createFlagsmith(flagsmithServerKey(flagsmithEnv));
const anthropic = new Anthropic({ timeout: 60_000 });

const app = express();
app.disable("x-powered-by");
// Render puts one proxy in front of the app; this makes req.ip the visitor's IP for rate limiting.
app.set("trust proxy", 1);
app.use(express.json({ limit: "64kb" }));
app.use(express.static(publicDir));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

app.use("/api", apiRouter({ flagsmith, anthropic, config }));
app.use(errorHandler);

const server = app.listen(config.port, () => {
  console.log(`PR Describer running on http://localhost:${config.port}`);
  console.log(`Flagsmith environment: ${flagsmithEnv}`);
  console.log(`Spend cap: $${config.spendCapUsd}, generate limit: ${config.generateLimitPerHour}/hour per IP`);
});

// Render sends SIGTERM before it stops or sleeps the server. Stop taking requests, then send the
// last batch of Flagsmith events (they're buffered for up to 10 seconds) before exiting.
let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  // If anything hangs, exit anyway before the host kills the process.
  setTimeout(() => process.exit(1), 10_000).unref();
  server.close();
  server.closeIdleConnections();
  try {
    await flagsmith.close(8_000);
  } catch (error) {
    console.error(`Flagsmith close failed: ${error instanceof Error ? error.name : "unknown error"}`);
  }
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
