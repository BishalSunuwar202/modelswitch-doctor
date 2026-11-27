// Collects merged public PR diffs for the generation bank. No Claude calls, so it costs nothing.
// Run: npm run bank:collect
// Writes data/diffs/<owner>__<repo>__<number>.diff and data/diffs/index.json. Re-running keeps
// diffs already on disk and only fills repos that have fewer than PER_REPO.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { MAX_DIFF_CHARS } from "../shared/generate.js";
import { DIFFS_DIR, diffPath, type DiffSource, INDEX_PATH, readIndex } from "./store.js";

const run = promisify(execFile);

// A mix of languages and change types. All are MIT, Apache-2.0 or BSD licensed; the license is
// recorded per diff because this repo goes public.
const REPOS = [
  "honojs/hono",
  "sindresorhus/ky",
  "vitest-dev/vitest",
  "psf/requests",
  "pallets/flask",
  "encode/httpx",
  "spf13/cobra",
  "gin-gonic/gin",
  "BurntSushi/ripgrep",
  "clap-rs/clap",
];
const PER_REPO = 4;
const MIN_DIFF_CHARS = 300;
const PAGE_SIZE = 60;

// Same patterns as .githooks/pre-commit, so a collected diff never blocks the commit.
const KEY_SHAPED = /sk-ant-[A-Za-z0-9_-]{16,}|ser\.[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;

interface PullSummary {
  number: number;
  title: string;
  html_url: string;
  merged_at: string | null;
  user: { login: string; type: string } | null;
}

async function gh(path: string, accept?: string): Promise<string> {
  const args = ["api", path];
  if (accept) args.push("-H", `Accept: ${accept}`);
  const { stdout } = await run("gh", args, { maxBuffer: 32 * 1024 * 1024 });
  return stdout;
}

async function repoLicense(fullName: string): Promise<string> {
  const repo = JSON.parse(await gh(`repos/${fullName}`)) as { license: { spdx_id: string } | null };
  return repo.license?.spdx_id ?? "unknown";
}

const index = await readIndex();
const known = new Set(index.map((d) => d.id));
let skippedLarge = 0;
let skippedSmall = 0;
let skippedKeyShaped = 0;

for (const fullName of REPOS) {
  const [owner, repo] = fullName.split("/") as [string, string];
  let have = index.filter((d) => d.owner === owner && d.repo === repo).length;
  if (have >= PER_REPO) {
    console.log(`${fullName}: already has ${have}`);
    continue;
  }

  const license = await repoLicense(fullName);
  const pulls = JSON.parse(await gh(`repos/${fullName}/pulls?state=closed&sort=updated&direction=desc&per_page=${PAGE_SIZE}`)) as PullSummary[];

  for (const pull of pulls) {
    if (have >= PER_REPO) break;
    if (!pull.merged_at) continue; // closed without merging
    if (pull.user?.type === "Bot") continue; // dependency bumps are mostly lockfile churn
    const id = `${owner}__${repo}__${pull.number}`;
    if (known.has(id)) continue;

    const diff = await gh(`repos/${fullName}/pulls/${pull.number}`, "application/vnd.github.diff");
    if (diff.length > MAX_DIFF_CHARS) {
      skippedLarge++;
      continue;
    }
    if (diff.length < MIN_DIFF_CHARS) {
      skippedSmall++;
      continue;
    }
    if (KEY_SHAPED.test(diff)) {
      skippedKeyShaped++;
      continue;
    }

    await writeFile(diffPath(id), diff);
    const source: DiffSource = {
      id,
      owner,
      repo,
      number: pull.number,
      title: pull.title,
      url: pull.html_url,
      repoUrl: `https://github.com/${fullName}`,
      license,
      mergedAt: pull.merged_at,
      chars: diff.length,
    };
    index.push(source);
    known.add(id);
    have++;
    console.log(`  + ${id} (${diff.length} chars) ${pull.title}`);
  }
  console.log(`${fullName}: ${have} diffs (${license})`);
}

index.sort((a, b) => a.id.localeCompare(b.id));
await writeFile(INDEX_PATH, `${JSON.stringify(index, null, 2)}\n`);

// Every index entry must have its diff file on disk.
const missing = index.filter((d) => !existsSync(diffPath(d.id)));
if (missing.length > 0) throw new Error(`Index lists ${missing.length} diffs with no file in ${DIFFS_DIR}.`);
const sizes = await Promise.all(index.map(async (d) => (await readFile(diffPath(d.id), "utf8")).length));

console.log("---");
console.log(`Diffs: ${index.length} across ${new Set(index.map((d) => `${d.owner}/${d.repo}`)).size} repos`);
console.log(`Size: ${Math.min(...sizes)}–${Math.max(...sizes)} chars, mean ${Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length)}`);
console.log(`Skipped this run: ${skippedLarge} over ${MAX_DIFF_CHARS} chars, ${skippedSmall} under ${MIN_DIFF_CHARS}, ${skippedKeyShaped} key-shaped`);
