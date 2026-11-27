// App settings read from the environment once at startup. Unset or empty means the default;
// anything else must parse cleanly or the server refuses to start (Number("") is 0, which
// would silently set the spend cap to zero, so "" is treated as unset rather than coerced).
export interface AppConfig {
  port: number;
  spendCapUsd: number;
  generateLimitPerHour: number;
  trackLimitPerHour: number;
}

function readNumber(name: string, fallback: number, isValid: (n: number) => boolean, rule: string): number {
  const raw = process.env[name]?.trim();
  if (raw === undefined || raw === "") {
    return fallback;
  }
  const value = Number(raw);
  if (!isValid(value)) {
    throw new Error(`${name} must be ${rule} (got "${raw}").`);
  }
  return value;
}

const positiveInt = (n: number) => Number.isInteger(n) && n >= 1;

export function loadConfig(): AppConfig {
  return {
    port: readNumber("PORT", 3000, (n) => Number.isInteger(n) && n >= 1 && n <= 65535, "a port number"),
    spendCapUsd: readNumber("SPEND_CAP_USD", 1.5, (n) => Number.isFinite(n) && n >= 0, "a number of dollars, 0 or more"),
    generateLimitPerHour: readNumber("RATE_LIMIT_PER_HOUR", 10, positiveInt, "a whole number, 1 or more"),
    trackLimitPerHour: readNumber("TRACK_LIMIT_PER_HOUR", 60, positiveInt, "a whole number, 1 or more"),
  };
}
