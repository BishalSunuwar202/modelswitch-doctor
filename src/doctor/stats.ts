// Statistics for the Experiment Doctor, by hand (no dependency): a chi-square goodness-of-fit test
// for sample-ratio mismatch and a normal-approximation interval for a difference of proportions.

// Two-sided 95% normal quantile.
export const Z_95 = 1.959963984540054;

// ln Γ(x) for x > 0 (Lanczos, g = 7, n = 9; about 15 significant digits).
const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];
function lnGamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
  const z = x - 1;
  let sum = LANCZOS[0]!;
  for (let i = 1; i < LANCZOS.length; i++) sum += LANCZOS[i]! / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(sum);
}

// Regularized upper incomplete gamma Q(a, x) = 1 − P(a, x): series below a + 1, continued fraction above.
function gammaQ(a: number, x: number): number {
  if (x <= 0) return 1;
  const lnPrefix = a * Math.log(x) - x - lnGamma(a);
  if (x < a + 1) {
    let term = 1 / a;
    let sum = term;
    for (let n = 1; n < 1000; n++) {
      term *= x / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-16) break;
    }
    return 1 - sum * Math.exp(lnPrefix);
  }
  // Modified Lentz.
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-16) break;
  }
  return Math.exp(lnPrefix) * h;
}

// P(X² ≥ statistic) for a chi-square distribution with df degrees of freedom.
export function chiSquarePValue(statistic: number, df: number): number {
  if (!(df >= 1) || !Number.isInteger(df)) throw new Error(`df must be a positive integer (got ${df}).`);
  if (!(statistic >= 0)) throw new Error(`statistic must be 0 or more (got ${statistic}).`);
  return Math.min(1, Math.max(0, gammaQ(df / 2, statistic / 2)));
}

export interface GofResult {
  statistic: number;
  df: number;
  pValue: number;
  expected: number[];
}

// Goodness of fit of observed counts against planned weights (any positive scale, e.g. percentages).
export function chiSquareGof(observed: number[], weights: number[]): GofResult {
  if (observed.length !== weights.length) throw new Error("observed and weights must have the same length.");
  if (observed.length < 2) throw new Error("need at least two arms.");
  if (weights.some((w) => !(w > 0))) throw new Error("every planned weight must be above 0.");
  if (observed.some((o) => !(o >= 0))) throw new Error("observed counts must be 0 or more.");
  const total = observed.reduce((a, b) => a + b, 0);
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const expected = weights.map((w) => (total * w) / weightSum);
  const statistic = total === 0 ? 0 : observed.reduce((s, o, i) => s + (o - expected[i]!) ** 2 / expected[i]!, 0);
  const df = observed.length - 1;
  return { statistic, df, pValue: chiSquarePValue(statistic, df), expected };
}

export interface Proportion {
  n: number;
  successes: number;
}

export interface DiffCi {
  control: number;
  variant: number;
  diff: number; // variant − control, as a fraction
  se: number;
  ciLow: number;
  ciHigh: number;
}

function rate(p: Proportion, label: string): number {
  if (!(p.n > 0)) throw new Error(`${label} has no samples.`);
  if (!(p.successes >= 0) || p.successes > p.n) throw new Error(`${label} successes must be between 0 and n.`);
  return p.successes / p.n;
}

// 95% Wald interval for (variant rate − control rate), unpooled variance.
export function diffOfProportionsCi(control: Proportion, variant: Proportion): DiffCi {
  const pc = rate(control, "control");
  const pv = rate(variant, "variant");
  const diff = pv - pc;
  const se = Math.sqrt((pc * (1 - pc)) / control.n + (pv * (1 - pv)) / variant.n);
  return { control: pc, variant: pv, diff, se, ciLow: diff - Z_95 * se, ciHigh: diff + Z_95 * se };
}
