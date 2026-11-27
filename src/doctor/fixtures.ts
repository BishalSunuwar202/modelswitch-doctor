// Test fixtures shared by the doctor tests: the two saved Simulation snapshots, and a copy of 1412
// with every count replaced so each rule can be driven on its own.
import { readFileSync } from "node:fs";
import type { Snapshot } from "./verdict.js";

export const snapshotFile = (id: number) =>
  new URL(`../../data/snapshots/simulation-experiment-${id}.json`, import.meta.url);

export const load = (id: number): Snapshot => JSON.parse(readFileSync(snapshotFile(id), "utf8"));

export interface Arms {
  exposures: Record<string, number>;
  copies?: Record<string, number>;
  costMean?: Record<string, number>;
}

export function synthetic({ exposures, copies, costMean }: Arms): Snapshot {
  const s = load(1412) as any;
  const points = [{ bucket: "2026-11-27T13:00:00+00:00", new_identities: { ...exposures } }];
  s.exposures.exposures.payload.timeseries.points = points;
  s.results.results.payload.exposures_timeseries.points = points;
  const [copy, cost] = s.results.results.payload.metrics;
  copy.variants = {};
  cost.variants = {};
  for (const [key, n] of Object.entries(exposures)) {
    const c = copies?.[key] ?? Math.round(n * 0.6);
    copy.variants[key] = { n, sum: c, sum_squares: c };
    const m = costMean?.[key] ?? (key === "control" ? 0.019 : 0.0005);
    cost.variants[key] = { n, sum: m * n, sum_squares: m * m * n };
  }
  return s as Snapshot;
}

// SHIP_VARIANT: the CI lower bound stays above −3 points and the variant is cheaper.
export const shipSnapshot = () => synthetic({ exposures: { control: 4000, haiku: 4000 }, copies: { control: 2400, haiku: 2396 } });
