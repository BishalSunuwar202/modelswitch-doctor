// ROLLOUT_LOG.md: the audit trail of every rollout action, approval and result. Committed.
import { appendFile, readFile, writeFile } from "node:fs/promises";

export const LOG_FILE = "ROLLOUT_LOG.md";

export interface LogRow {
  time: string; // ISO, UTC
  env: string;
  experiment: number;
  step: string;
  action: string;
  approval: string; // "human typed yes", "dry-run", "declined (…)", "override: <reason>", "none (…)"
  result: string;
}

const HEADER = `# Rollout log

Every \`npm run doctor -- rollout\` action, approval and result, appended by \`src/doctor/log.ts\`.

| Time (UTC) | Env | Experiment | Step | Action | Approval | Result |
|---|---|---|---|---|---|---|
`;

const cell = (s: string | number) => String(s).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");

export function formatRow(r: LogRow): string {
  return `| ${[r.time, r.env, r.experiment, r.step, r.action, r.approval, r.result].map(cell).join(" | ")} |\n`;
}

export async function appendLog(row: LogRow, file = LOG_FILE): Promise<void> {
  try {
    await readFile(file, "utf8");
  } catch {
    await writeFile(file, HEADER);
  }
  await appendFile(file, formatRow(row));
}
