import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, "../../public");
const port = Number(process.env.PORT ?? 3000);

const app = express();
app.use(express.json());
app.use(express.static(publicDir));

app.get("/health", (_req, res) => {
  res.json({ ok: true });
});

const server = app.listen(port, () => {
  console.log(`PR Describer running on http://localhost:${port}`);
});

// Render sends SIGTERM before it stops or sleeps the server.
// In H3 this is also where the Flagsmith client is closed, so the last batch of events is sent.
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
