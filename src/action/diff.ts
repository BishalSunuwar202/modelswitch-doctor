// Lockfiles are huge and say nothing a reviewer reads, so they are dropped before the size check.
// Every other file is kept whole: the arms must see the same full change (see MAX_DIFF_CHARS).
const NOISE = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "bun.lock",
  "Cargo.lock",
  "poetry.lock",
  "uv.lock",
  "Pipfile.lock",
  "Gemfile.lock",
  "composer.lock",
  "go.sum",
]);

export function dropNoise(diff: string): { diff: string; dropped: string[] } {
  const sections = diff.split(/^(?=diff --git )/m);
  const dropped: string[] = [];
  const kept = sections.filter((section) => {
    const path = /^diff --git a\/.* b\/(.+)$/m.exec(section)?.[1];
    const name = path?.split("/").pop();
    if (name && NOISE.has(name)) {
      dropped.push(path!);
      return false;
    }
    return true;
  });
  return { diff: kept.join(""), dropped };
}
