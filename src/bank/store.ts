// File layout and types for the generation bank. The simulator reads the same bank.json.
import { existsSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Arm } from "../shared/models.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const DATA_DIR = path.join(ROOT, "data");
export const DIFFS_DIR = path.join(DATA_DIR, "diffs");
export const INDEX_PATH = path.join(DIFFS_DIR, "index.json");
export const BANK_PATH = path.join(DATA_DIR, "bank.json");

export function diffPath(id: string): string {
  return path.join(DIFFS_DIR, `${id}.diff`);
}

export interface DiffSource {
  id: string; // "<owner>__<repo>__<number>", also the diff's file name
  owner: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  repoUrl: string;
  license: string; // SPDX id of the source repo
  mergedAt: string;
  chars: number;
}

export interface JudgeResult {
  score: number; // 1-5
  copyProbability: number; // 0-1
  reason: string;
  usd: number;
  inputTokens: number;
  outputTokens: number;
}

export interface ArmResult {
  model: string;
  text: string;
  usd: number;
  inputTokens: number;
  outputTokens: number;
  stopReason: string | null;
  judge: JudgeResult | null; // null when the judge refused, ran out of tokens or returned bad JSON
}

export interface BankEntry {
  id: string;
  source: DiffSource;
  diffChars: number;
  arms: Record<Arm, ArmResult>;
}

export interface Bank {
  version: 1;
  judgeModel: string;
  spentUsd: number; // every Claude call this bank has paid for, including skipped diffs
  skipped: { id: string; reason: string }[];
  entries: BankEntry[];
}

export async function readIndex(): Promise<DiffSource[]> {
  if (!existsSync(INDEX_PATH)) return [];
  return JSON.parse(await readFile(INDEX_PATH, "utf8")) as DiffSource[];
}

export async function readBank(judgeModel: string): Promise<Bank> {
  if (!existsSync(BANK_PATH)) return { version: 1, judgeModel, spentUsd: 0, skipped: [], entries: [] };
  return JSON.parse(await readFile(BANK_PATH, "utf8")) as Bank;
}

// Write to a temp file and rename, so a crash mid-write never leaves a half-written bank.
export async function writeBank(bank: Bank): Promise<void> {
  const tmp = `${BANK_PATH}.tmp`;
  await writeFile(tmp, `${JSON.stringify(bank, null, 2)}\n`);
  await rename(tmp, BANK_PATH);
}

// Entries the simulator can use: both arms have a judge score.
export function judgedEntries(bank: Bank): BankEntry[] {
  return bank.entries.filter((e) => e.arms.opus.judge !== null && e.arms.haiku.judge !== null);
}
