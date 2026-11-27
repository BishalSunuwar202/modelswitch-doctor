// Request body rules for the two POST routes. The page reads MAX_DIFF_CHARS from /api/config,
// so the limit lives only in src/shared/generate.ts.
import { MAX_DIFF_CHARS } from "../shared/generate.js";

export type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

const IDENTITY = /^[A-Za-z0-9_-]{1,64}$/;
const GENERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function asObject(body: unknown): Record<string, unknown> | null {
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

function checkIdentity(value: unknown): string | null {
  return typeof value === "string" && IDENTITY.test(value) ? value : null;
}

export function parseGenerateBody(body: unknown): Parsed<{ diff: string; identity: string }> {
  const fields = asObject(body);
  if (!fields) return { ok: false, message: "Send a JSON object with diff and identity." };

  const { diff } = fields;
  if (typeof diff !== "string") return { ok: false, message: "diff must be a string." };
  // A whitespace-only diff has nothing to describe, so it counts as empty.
  if (diff.trim() === "") return { ok: false, message: "Paste a diff first." };
  if (diff.length > MAX_DIFF_CHARS) {
    return { ok: false, message: `Diff is too long. The limit is ${MAX_DIFF_CHARS.toLocaleString("en-US")} characters.` };
  }

  const identity = checkIdentity(fields.identity);
  if (!identity) return { ok: false, message: "identity must be 1–64 letters, digits, _ or -." };

  return { ok: true, value: { diff, identity } };
}

export function parseTrackBody(body: unknown): Parsed<{ identity: string; generationId: string }> {
  const fields = asObject(body);
  if (!fields) return { ok: false, message: "Send a JSON object with identity and generationId." };

  const identity = checkIdentity(fields.identity);
  if (!identity) return { ok: false, message: "identity must be 1–64 letters, digits, _ or -." };

  const { generationId } = fields;
  if (typeof generationId !== "string" || !GENERATION_ID.test(generationId)) {
    return { ok: false, message: "generationId is missing or malformed." };
  }

  return { ok: true, value: { identity, generationId } };
}
