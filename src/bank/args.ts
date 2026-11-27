// Flags for `npm run bank:run`. Pure so the tests can check every rejection without a Claude call.
import { parseArgs } from "node:util";

// The bank's whole share of the $5 budget. --max-usd can lower it, never raise it.
export const MAX_USD_CAP = 2.5;

export interface BankArgs {
  maxUsd: number;
  limit: number | undefined;
}

// Plain decimals only: rejects "", "abc", "-1", "1e9" and "Infinity" before Number() can coerce them.
const DECIMAL = /^\d+(\.\d+)?$/;
const POSITIVE_INT = /^[1-9]\d*$/;

export function parseBankArgs(argv: string[]): BankArgs {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      "max-usd": { type: "string" },
      limit: { type: "string" },
    },
  });

  let maxUsd = MAX_USD_CAP;
  const rawMax = values["max-usd"];
  if (rawMax !== undefined) {
    if (!DECIMAL.test(rawMax)) throw new Error(`--max-usd must be a plain number like 0.5 (got "${rawMax}").`);
    maxUsd = Number(rawMax);
    if (maxUsd <= 0 || maxUsd > MAX_USD_CAP) {
      throw new Error(`--max-usd must be above 0 and at most ${MAX_USD_CAP} (got ${rawMax}).`);
    }
  }

  let limit: number | undefined;
  const rawLimit = values.limit;
  if (rawLimit !== undefined) {
    if (!POSITIVE_INT.test(rawLimit)) throw new Error(`--limit must be a whole number of at least 1 (got "${rawLimit}").`);
    limit = Number(rawLimit);
  }

  return { maxUsd, limit };
}
