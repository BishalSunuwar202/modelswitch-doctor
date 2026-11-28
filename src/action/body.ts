// What the GitHub Action writes into a pull request body, and how it finds it again at merge.
// Pure functions only, so every rule here is unit-tested without GitHub, Flagsmith or Claude.
import { createHash } from "node:crypto";

const START = "<!-- modelswitch-doctor:start";
const END = "<!-- modelswitch-doctor:end -->";
export const FOOTER = "<sub>Drafted automatically from the diff. Edit or delete it as you like.</sub>";

// GitHub rejects bodies over 65,536 characters; leave room for the author's own text.
const MAX_TEXT_CHARS = 30_000;

export const textHash = (text: string) => createHash("sha256").update(text.trim()).digest("hex").slice(0, 12);

// One Flagsmith identity per pull request, so each PR is one exposure. It holds no username.
export const prIdentity = (repoId: number, prNumber: number) => `pr-${repoId}-${prNumber}`;

export type Plan =
  | { action: "fill" } // the body is empty: the description becomes the body
  | { action: "append" } // the author wrote something and appending is on: add it below
  | { action: "skip"; reason: string };

// HTML comments and whitespace only (an untouched PR template often looks like this) counts as empty.
const isEmpty = (body: string) => body.replace(/<!--[\s\S]*?-->/g, "").trim() === "";

export function plan(body: string | null, { append }: { append: boolean }): Plan {
  const text = body ?? "";
  if (text.includes(START)) return { action: "skip", reason: "this pull request already has a description from the action" };
  if (isEmpty(text)) return { action: "fill" };
  if (append) return { action: "append" };
  return { action: "skip", reason: "the author already wrote a description (set MODELSWITCH_APPEND=true to add one below it)" };
}

// The model's text goes into a public PR body, so it must not be able to:
// - fake or break our markers (any HTML comment is removed),
// - notify people (@mentions get a zero-width space),
// - close issues on merge ("fixes #12" gets a zero-width space after the #).
export function sanitize(text: string): string {
  let out = text.replace(/<!--[\s\S]*?-->/g, "").replace(/<!--|-->/g, "");
  out = out.replace(/(^|[^\w`/.@])@([A-Za-z0-9])/g, "$1@​$2");
  out = out.replace(/\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?)(:?\s+)([\w.-]+\/[\w.-]+)?#(\d)/gi, "$1$2$3#​$4");
  out = out.trim();
  return out.length > MAX_TEXT_CHARS ? `${out.slice(0, MAX_TEXT_CHARS)}\n\n…(cut to fit)` : out;
}

export function block(text: string): string {
  return `${START} sha=${textHash(text)} -->\n${text}\n\n${FOOTER}\n${END}`;
}

export function compose(body: string | null, text: string, action: "fill" | "append"): string {
  const ours = block(text);
  return action === "fill" ? ours : `${(body ?? "").trimEnd()}\n\n${ours}`;
}

export type Found = { kept: false } | { kept: true; edited: boolean };

// At merge: is our block still in the body? It counts as kept even if the author edited it,
// the same way copying a description and then tweaking it counts in the web app.
export function findKept(body: string | null): Found {
  const text = body ?? "";
  const start = text.indexOf(START);
  if (start === -1) return { kept: false };
  const headerEnd = text.indexOf("-->", start);
  const end = text.indexOf(END, headerEnd);
  if (headerEnd === -1 || end === -1) return { kept: false };
  const sha = /sha=([0-9a-f]{12})/.exec(text.slice(start, headerEnd))?.[1];
  let inner = text.slice(headerEnd + 3, end).trim();
  if (inner.endsWith(FOOTER)) inner = inner.slice(0, -FOOTER.length).trim();
  if (inner === "") return { kept: false };
  return { kept: true, edited: sha !== textHash(inner) };
}
