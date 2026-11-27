// The five human lines of `doctor check`.
import { signed, type Report } from "./verdict.js";
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const usd = (x: number) => `$${x.toPrecision(3)}`;

export function formatReport(r: Report): string {
  const arms = [r.arms.control, ...r.arms.variants];
  const untrusted = r.verdict === "BROKEN" ? " (not trusted: run is BROKEN)" : "";
  const env = r.experiment.env ? `, ${r.experiment.env}` : "";
  const asOf = r.asOf.results ? `, results as of ${r.asOf.results}` : "";

  const line1 = `Verdict: ${r.verdict}  (experiment ${r.experiment.id} "${r.experiment.name}"${env}${asOf})`;

  const unknown = new Set(r.unknownKeys.map((u) => u.key));
  const keys = [...arms, ...r.unknownKeys.map((u) => u.key)];
  const counts = keys.map((k) => `${k} ${r.exposures.byKey[k] ?? 0}${unknown.has(k) ? " (unknown key)" : ""}`).join(", ");
  const fromSnapshot = r.plannedSplitSource === "snapshot" ? ` from snapshot taken ${r.plannedSplitTakenAt ?? "earlier"}` : "";
  const plan = r.plannedSplit ? ` (planned ${arms.map((a) => r.plannedSplit![a]).join("/")}${fromSnapshot})` : "";
  let srm: string;
  if (r.unknownKeys.length > 0) srm = "SRM not tested (unknown keys)";
  else if (r.srm) srm = `SRM χ² p = ${r.srm.pValue < 0.001 ? r.srm.pValue.toExponential(1) : r.srm.pValue.toFixed(3)}`;
  else srm = `SRM not tested (${r.srmSkipped})`;
  const flagsmithSrm = r.srm?.flagsmithPValue != null ? `, Flagsmith p = ${r.srm.flagsmithPValue.toPrecision(3)}` : "";
  const line2 = `Exposures: ${counts}${plan} · ${srm}${flagsmithSrm}`;

  const notJudged = r.unknownKeys.length > 0 ? ": not judged, the data is split across unknown variant keys" : null;
  let line3: string;
  if (notJudged) {
    line3 = `${r.primary?.name ?? "Copy rate"}${notJudged}`;
  } else if (r.primary) {
    const p = r.primary;
    const perArm = arms.map((a) => `${a} ${pct(p.byArm[a]!.rate)} (${p.byArm[a]!.conversions}/${p.byArm[a]!.n})`).join(", ");
    line3 =
      `${p.name}${untrusted}: ${perArm} · diff ${signed(p.diffPoints)} pts, ` +
      `95% CI [${signed(p.ciLowPoints)}, ${signed(p.ciHighPoints)}] (margin ${signed(p.marginPoints, 0)})`;
  } else {
    line3 = `Copy rate${untrusted}: no result yet`;
  }

  let line4: string;
  if (notJudged) {
    line4 = `${r.cost?.name ?? "Cost per generation"}${notJudged}`;
  } else if (r.cost) {
    const c = r.cost;
    const perArm = arms.filter((a) => c.meanByArm[a] !== undefined).map((a) => `${a} ${usd(c.meanByArm[a]!)}`).join(", ");
    line4 = `${c.name}${untrusted}: ${perArm} · ${signed(c.changePct)}%`;
  } else {
    line4 = `Cost per generation${untrusted}: no usable result`;
  }

  return [line1, line2, line3, line4, `Reason: ${r.reason}`].join("\n");
}
