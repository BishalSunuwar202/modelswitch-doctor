// The fields of GitHub's pull_request event payload the action uses, checked before use.
export interface ParsedEvent {
  action: string;
  number: number;
  repoId: number;
  repo: string; // owner/name
  draft: boolean;
  merged: boolean;
}

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const isPositiveInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const obj = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export function parseEvent(payload: unknown): ParsedEvent {
  const event = obj(payload);
  const pr = obj(event?.pull_request);
  const repository = obj(event?.repository);
  if (!event || !pr || !repository) throw new Error("The event is not a pull_request event (no pull_request or repository).");

  const { action } = event;
  if (typeof action !== "string" || action === "") throw new Error("The event has no action.");
  if (!isPositiveInt(pr.number)) throw new Error("pull_request.number must be a positive whole number.");
  if (!isPositiveInt(repository.id)) throw new Error("repository.id must be a positive whole number.");
  if (typeof repository.full_name !== "string" || !REPO.test(repository.full_name)) {
    throw new Error("repository.full_name must look like owner/name.");
  }
  return {
    action,
    number: pr.number,
    repoId: repository.id,
    repo: repository.full_name,
    draft: pr.draft === true,
    merged: pr.merged === true,
  };
}
