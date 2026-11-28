// The human output of `doctor check`, in labelled sections:
//   Experiment  which run, where, how fresh
//   Integrity   one ✔ ✘ ! – item per check, each with its detail
//   Confidence  the primary metric's gap and its 95% CI (nothing else)
//   Business    cost per generation and the quality limit
//   Verdict     the rules' verdict and reason
// BROKEN data gets "not evaluated" in Confidence and Business, so no untrustworthy number is shown.
import { stamp, type IntegrityStatus } from "./integrity.js";
import { marginText, signed, type Report } from "./verdict.js";

export const MAX_LINE = 110;
export const LABEL_WIDTH = 12;
const NAME_WIDTH = 19; // "exposures received" plus a space
const SYMBOL: Record<IntegrityStatus, string> = { pass: "✔", fail: "✘", warn: "!", skip: "–" };
const NOT_EVALUATED = "not evaluated: integrity failed";

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const usd = (x: number) => `$${x.toPrecision(3)}`;

// Word-wraps `text` to MAX_LINE: the first line starts with `first`, the rest are indented to `indent`.
export function wrap(first: string, text: string, indent = first.length): string[] {
  const lines: string[] = [];
  let line = first;
  let fresh = true;
  for (const word of text.split(" ")) {
    if (!fresh && line.length + 1 + word.length > MAX_LINE) {
      lines.push(line);
      line = " ".repeat(indent) + word;
    } else {
      line += (fresh ? "" : " ") + word;
    }
    fresh = false;
  }
  lines.push(line);
  return lines;
}

// One labelled section: each entry starts a new line under the label.
export function labelled(label: string, entries: string[]): string[] {
  return entries.flatMap((text, i) => wrap(i === 0 ? label.padEnd(LABEL_WIDTH) : " ".repeat(LABEL_WIDTH), text, LABEL_WIDTH));
}

function needsText(r: Report): string | null {
  const parts = [r.arms.control, ...r.arms.variants]
    .map((a) => {
      const e = r.needs.exposures[a] ?? 0;
      const c = r.needs.conversions[a] ?? 0;
      const want = [e > 0 ? `${e} more exposures` : null, c > 0 ? `${c} more conversions` : null].filter(Boolean);
      return want.length ? `${a} ${want.join(" and ")}` : null;
    })
    .filter((x) => x !== null);
  return parts.length ? `needs: ${parts.join("; ")}` : null;
}

function confidence(r: Report): string[] {
  if (r.verdict === "BROKEN") return [NOT_EVALUATED];
  const needs = r.verdict === "NEED_MORE_DATA" ? needsText(r) : null;
  const p = r.primary;
  if (!p) {
    const none = r.verdict === "NEED_MORE_DATA" ? "no gap on the primary metric yet" : `not evaluated: ${r.reason}`;
    return needs ? [none, needs] : [none];
  }
  const arms = [r.arms.control, ...r.arms.variants];
  const perArm = arms.map((a) => `${a} ${pct(p.byArm[a]!.rate)} (${p.byArm[a]!.conversions}/${p.byArm[a]!.n})`).join(", ");
  const gap = `${p.name}: ${perArm}; gap ${signed(p.diffPoints)} pts, 95% CI [${signed(p.ciLowPoints)}, ${signed(p.ciHighPoints)}]`;
  return needs ? [gap, needs] : [gap];
}

function business(r: Report): string[] {
  if (r.verdict === "BROKEN") return [NOT_EVALUATED];
  const arms = [r.arms.control, ...r.arms.variants];
  const c = r.cost;
  const cost = c
    ? `${c.name}: ${arms.filter((a) => c.meanByArm[a] !== undefined).map((a) => `${a} ${usd(c.meanByArm[a]!)}`).join(", ")} (${signed(c.changePct)}%)`
    : "cost: no usable result";
  const p = r.primary;
  const variant = r.arms.variants[0];
  if (!p || !variant) return [cost];
  const limit = `quality limit ${marginText(p.marginPoints)} pts on ${p.name.toLowerCase()} →`;
  const within = `${variant} is within ${marginText(-p.marginPoints).replace("+", "")} pts (CI low ${signed(p.ciLowPoints)})`;
  if (r.verdict === "NEED_MORE_DATA") return [cost, `${limit} not judged until there is enough data`];
  return [cost, p.ciLowPoints > p.marginPoints ? `${limit} met: ${within}` : `${limit} not met: could not show ${within}`];
}

export function formatReport(r: Report): string {
  const where = [r.experiment.env, r.asOf.results ? `results as of ${stamp(r.asOf.results)}` : null].filter(Boolean);
  const experiment = [`${r.experiment.id} "${r.experiment.name}"`, ...where].join(" · ");

  const integrity = r.integrity.flatMap((item, i) =>
    wrap(
      `${i === 0 ? "Integrity".padEnd(LABEL_WIDTH) : " ".repeat(LABEL_WIDTH)}${SYMBOL[item.status]} ${item.name.padEnd(NAME_WIDTH)} `,
      item.detail,
    ),
  );

  return [
    ...labelled("Experiment", [experiment]),
    ...integrity,
    ...labelled("Confidence", confidence(r)),
    ...labelled("Business", business(r)),
    ...labelled("Verdict", [`${r.verdict}: ${r.reason}`]),
  ].join("\n");
}
