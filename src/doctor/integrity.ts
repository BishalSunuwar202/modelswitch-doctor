// The integrity checklist `check` prints before any number. It restates what the verdict rules
// already found; it adds no rules. A check fails only for what makes the verdict BROKEN (rule 0:
// unknown variant keys, rule 1: traffic split), so a fail appears if and only if the run is BROKEN.
// Missing data is a warning: the rules call that NEED_MORE_DATA, not BROKEN.
import type { Report } from "./verdict.js";

export type IntegrityStatus = "pass" | "fail" | "warn" | "skip";
export interface IntegrityItem {
  name: string;
  status: IntegrityStatus;
  detail: string;
}
type Facts = Omit<Report, "integrity" | "verdict" | "rule" | "reason">;

export const stamp = (iso: string | null | undefined) => (iso ? iso.replace(/\.\d+Z$/, "Z") : null);
export const pValue = (p: number) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));
export const listAnd = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function integrityChecks(
  r: Facts,
  extra: { zeroPlanHit: string[]; missingMetrics: string[]; metricNames: string[] },
): IntegrityItem[] {
  const arms = [r.arms.control, ...r.arms.variants];
  const counts = arms.map((a) => `${a} ${r.exposures.byKey[a] ?? 0}`).join(", ");
  const items: IntegrityItem[] = [];
  const add = (name: string, status: IntegrityStatus, detail: string) => items.push({ name, status, detail });

  const decided = r.experiment.rolloutDecision ? `, rollout_decision=${r.experiment.rolloutDecision}` : "";
  add("experiment found", "pass", `status ${r.experiment.status}${decided}`);

  const empty = arms.filter((a) => (r.exposures.byKey[a] ?? 0) === 0);
  if (empty.length > 0) add("exposures received", "warn", `no exposures yet for ${listAnd(empty)} (${counts})`);
  else add("exposures received", "pass", counts);

  if (r.unknownKeys.length > 0) {
    const keys = r.unknownKeys.map((u) => `"${u.key}": ${u.count} exposures (${pct(u.share)})`).join("; ");
    add("variant names", "fail", `unknown key${r.unknownKeys.length > 1 ? "s" : ""} ${keys}; only ${listAnd(arms)} are valid`);
  } else {
    add("variant names", "pass", `only ${listAnd(arms)}`);
  }

  const source = r.plannedSplitSource === "snapshot" ? ` from snapshot taken ${stamp(r.plannedSplitTakenAt) ?? "earlier"}` : "";
  const planned = r.plannedSplit ? `planned ${arms.map((a) => r.plannedSplit![a]).join("/")}${source}` : "";
  const flagsmith = r.srm?.flagsmithPValue != null ? ` (Flagsmith p = ${r.srm.flagsmithPValue.toPrecision(3)})` : "";
  if (r.unknownKeys.length > 0) {
    add("traffic split", "skip", "not tested: unknown keys hold part of the traffic");
  } else if (extra.zeroPlanHit.length > 0) {
    add("traffic split", "fail", `${listAnd(extra.zeroPlanHit)} got exposures but was planned at 0%`);
  } else if (!r.plannedSplit) {
    add("traffic split", "skip", `not tested: no planned split (${r.srmSkipped?.replace(/^planned split unknown: /, "") ?? "unknown"})`);
  } else if (!r.srm) {
    add("traffic split", "skip", `not tested: ${r.srmSkipped ?? "no SRM result"}`);
  } else if (r.srm.pValue < r.srm.threshold) {
    add("traffic split", "fail", `${planned}, χ² p = ${pValue(r.srm.pValue)} < ${r.srm.threshold}${flagsmith}`);
  } else {
    add("traffic split", "pass", `${planned}, χ² p = ${pValue(r.srm.pValue)} (fails below ${r.srm.threshold})${flagsmith}`);
  }

  const problems = [...extra.missingMetrics.map((m) => `missing ${m}`)];
  if (r.flagsmithInferenceNull) problems.push("Flagsmith's own inference is null for every metric");
  if (problems.length > 0) add("metrics complete", "warn", problems.join("; "));
  else add("metrics complete", "pass", `${listAnd(extra.metricNames)} for ${listAnd(arms)}`);

  return items;
}
