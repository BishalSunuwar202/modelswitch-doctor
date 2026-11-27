// Checks the web app's request validation against a running server. Makes no Claude calls:
// every case here is rejected before generation, or proves one field passed by failing on the next.
// Run: npm run check:app -- [baseUrl]   (default http://localhost:3101)
const base = process.argv[2] ?? "http://localhost:3101";

const UUID = "123e4567-e89b-42d3-a456-426614174000";
const MAX = 20_000;

interface Case {
  name: string;
  path: string;
  body?: string;
  contentType?: string;
  status: number;
  // Text the error message must contain, used to prove an earlier field was accepted.
  says?: string;
}

const json = (value: unknown) => JSON.stringify(value);

const cases: Case[] = [
  { name: "config exposes the limit", path: "/api/config", status: 200, says: String(MAX) },
  { name: "health", path: "/health", status: 200 },

  // Body shape
  { name: "malformed JSON", path: "/api/generate", body: "{diff:", status: 400 },
  { name: "text/plain body", path: "/api/generate", body: "hi", contentType: "text/plain", status: 400 },
  { name: "array body", path: "/api/generate", body: json([1]), status: 400 },
  { name: "null body", path: "/api/generate", body: "null", status: 400 },
  { name: "body over 64kb", path: "/api/generate", body: json({ diff: "x".repeat(70_000), identity: UUID }), status: 413 },

  // diff
  { name: "diff missing", path: "/api/generate", body: json({ identity: UUID }), status: 400 },
  { name: "diff null", path: "/api/generate", body: json({ diff: null, identity: UUID }), status: 400 },
  { name: "diff number", path: "/api/generate", body: json({ diff: 5, identity: UUID }), status: 400 },
  { name: "diff array", path: "/api/generate", body: json({ diff: ["a"], identity: UUID }), status: 400 },
  { name: "diff empty", path: "/api/generate", body: json({ diff: "", identity: UUID }), status: 400 },
  { name: "diff whitespace only", path: "/api/generate", body: json({ diff: "  \n\t", identity: UUID }), status: 400 },
  { name: "diff 20,001 chars", path: "/api/generate", body: json({ diff: "x".repeat(MAX + 1), identity: UUID }), status: 400, says: "too long" },
  // Passes the diff check, then fails on identity: proves exactly 20,000 is accepted.
  { name: "diff 20,000 chars accepted", path: "/api/generate", body: json({ diff: "x".repeat(MAX), identity: "" }), status: 400, says: "identity" },

  // identity on /api/generate
  { name: "identity missing", path: "/api/generate", body: json({ diff: "a" }), status: 400, says: "identity" },
  { name: "identity number", path: "/api/generate", body: json({ diff: "a", identity: 7 }), status: 400, says: "identity" },
  { name: "identity empty", path: "/api/generate", body: json({ diff: "a", identity: "" }), status: 400, says: "identity" },
  { name: "identity 65 chars", path: "/api/generate", body: json({ diff: "a", identity: "a".repeat(65) }), status: 400, says: "identity" },
  { name: "identity with space", path: "/api/generate", body: json({ diff: "a", identity: "a b" }), status: 400, says: "identity" },
  { name: "identity with dot", path: "/api/generate", body: json({ diff: "a", identity: "a.b" }), status: 400, says: "identity" },
  { name: "identity non-ASCII", path: "/api/generate", body: json({ diff: "a", identity: "ünï" }), status: 400, says: "identity" },
  { name: "identity with <>", path: "/api/generate", body: json({ diff: "a", identity: "<x>" }), status: 400, says: "identity" },
  { name: "identity path", path: "/api/generate", body: json({ diff: "a", identity: "../x" }), status: 400, says: "identity" },

  // /api/track
  { name: "track malformed JSON", path: "/api/track", body: "{", status: 400 },
  { name: "track identity missing", path: "/api/track", body: json({ generationId: UUID }), status: 400, says: "identity" },
  { name: "track identity bad", path: "/api/track", body: json({ identity: "a b", generationId: UUID }), status: 400, says: "identity" },
  // Passes identity at 64 chars, then fails on generationId.
  { name: "track identity 64 chars accepted", path: "/api/track", body: json({ identity: "a".repeat(64), generationId: "x" }), status: 400, says: "generationId" },
  { name: "track generationId missing", path: "/api/track", body: json({ identity: "abc" }), status: 400, says: "generationId" },
  { name: "track generationId number", path: "/api/track", body: json({ identity: "abc", generationId: 1 }), status: 400, says: "generationId" },
  // Well-formed but never issued: accepted silently (no event), so the route isn't an oracle.
  { name: "track unknown generation", path: "/api/track", body: json({ identity: "abc", generationId: UUID }), status: 204 },
];

function isErrorJson(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && typeof (parsed as { error?: unknown }).error === "string";
  } catch {
    return false;
  }
}

let failed = 0;
for (const c of cases) {
  const init: RequestInit = c.body === undefined
    ? {}
    : { method: "POST", body: c.body, headers: { "content-type": c.contentType ?? "application/json" } };
  let status = 0;
  let text = "";
  try {
    const res = await fetch(base + c.path, init);
    status = res.status;
    text = await res.text();
  } catch {
    text = "(no response)";
  }
  // Every error must be a short JSON {error} with no stack trace or file paths.
  const cleanError = status < 400 || (isErrorJson(text) && !/\bat \S|node_modules|\/Users\//.test(text));
  const ok = status === c.status && cleanError && (c.says === undefined || text.includes(c.says));
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${c.name}  (got ${status}${ok ? "" : `: ${text.slice(0, 80)}`})`);
}

console.log(`\n${cases.length - failed}/${cases.length} passed`);
process.exit(failed ? 1 : 0);
