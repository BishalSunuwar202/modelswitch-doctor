// In-memory guards that keep strangers from spending the Claude budget. All state here is lost on
// restart: the rate-limit windows, the running spend total and the list of recent generations.

const HOUR_MS = 60 * 60 * 1000;

// Fixed-window counter per key (the client IP). Old windows are pruned as new requests arrive.
export class RateLimiter {
  private windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number = HOUR_MS,
  ) {}

  // Counts one request. Returns 0 when allowed, or the seconds to wait when the limit is reached.
  take(key: string, now: number = Date.now()): number {
    this.prune(now);
    const window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      this.windows.set(key, { count: 1, resetAt: now + this.windowMs });
      return 0;
    }
    if (window.count >= this.limit) {
      return Math.max(1, Math.ceil((window.resetAt - now) / 1000));
    }
    window.count += 1;
    return 0;
  }

  private prune(now: number): void {
    if (this.windows.size < 1000) return;
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
  }
}

// Total Claude spend since the server started. It resets on every restart, and Render's free plan
// sleeps after about 15 minutes idle and restarts on the next visit, so the cap resets on every
// wake. This only limits one run of the server. The hard ceiling is the Claude Console workspace
// spend limit on the API key Render uses. The cap is checked
// before each call and the cost added after, so N requests in flight at once can overshoot the
// cap by up to N × one generation's cost (about $0.02 on Opus). That's acceptable for a demo.
export class SpendTracker {
  private spentUsd = 0;

  constructor(private readonly capUsd: number) {}

  get reached(): boolean {
    return this.spentUsd >= this.capUsd;
  }

  get spent(): number {
    return this.spentUsd;
  }

  add(usd: number): void {
    this.spentUsd += usd;
  }
}

// Remembers which identity each generation was for, so /api/track only counts a copy for a real
// generation, by the identity it was made for, once. Keeps the most recent `max` generations.
export class GenerationLog {
  private owners = new Map<string, string>();

  constructor(private readonly max: number = 10_000) {}

  record(generationId: string, identity: string): void {
    this.owners.set(generationId, identity);
    if (this.owners.size > this.max) {
      const oldest = this.owners.keys().next().value;
      if (oldest !== undefined) this.owners.delete(oldest);
    }
  }

  // True the first time a matching (generationId, identity) pair is claimed, false afterwards.
  claim(generationId: string, identity: string): boolean {
    if (this.owners.get(generationId) !== identity) return false;
    this.owners.delete(generationId);
    return true;
  }
}
