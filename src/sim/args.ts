// Flags for `npm run sim`. Pure so the tests can check every rejection without touching Flagsmith.
import { randomInt } from "node:crypto";
import { parseArgs } from "node:util";

export const DEFAULT_COUNT = 400;
export const MAX_COUNT = 2000;
const MAX_SEED = 2 ** 32 - 1; // the PRNG takes a 32-bit seed

export interface SimArgs {
  prefix: string;
  count: number;
  seed: number;
  broken: boolean;
}

// Lowercase letter first, then lowercase letters or digits: identities become "<prefix>_0001".
const PREFIX = /^[a-z][a-z0-9]{0,15}$/;
const NON_NEGATIVE_INT = /^\d+$/;

export function parseSimArgs(argv: string[]): SimArgs {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: false,
    options: {
      prefix: { type: "string" },
      count: { type: "string" },
      seed: { type: "string" },
      break: { type: "boolean", default: false },
    },
  });

  const prefix = values.prefix;
  if (prefix === undefined) throw new Error("--prefix is required (for example --prefix sim1), so every run uses fresh identities.");
  if (!PREFIX.test(prefix)) {
    throw new Error(`--prefix must be 1-16 lowercase letters or digits, starting with a letter (got "${prefix}").`);
  }

  let count = DEFAULT_COUNT;
  if (values.count !== undefined) {
    if (!NON_NEGATIVE_INT.test(values.count)) throw new Error(`--count must be a whole number (got "${values.count}").`);
    count = Number(values.count);
    if (count < 1 || count > MAX_COUNT) throw new Error(`--count must be between 1 and ${MAX_COUNT} (got ${count}).`);
  }

  let seed: number;
  if (values.seed === undefined) {
    seed = randomInt(0, MAX_SEED);
  } else {
    if (!NON_NEGATIVE_INT.test(values.seed)) throw new Error(`--seed must be a whole number of 0 or more (got "${values.seed}").`);
    seed = Number(values.seed);
    if (seed > MAX_SEED) throw new Error(`--seed must be at most ${MAX_SEED} (got ${values.seed}).`);
  }

  return { prefix, count, seed, broken: values.break };
}
