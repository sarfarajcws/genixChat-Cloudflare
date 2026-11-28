/**
 * Small in-memory sliding-window limiter (nothing persisted). Keys are opaque strings such as
 * "u:<userId>:message". Used inside one Durable Object / isolate; for limits that must hold across
 * isolates use the GuardDO instead.
 */
export class SlidingWindowLimiter {
  #hits = new Map<string, number[]>();
  #lastSweep = 0;

  constructor(
    private maxKeys = 100_000,
    public now: () => number = () => Date.now(),
  ) {}

  /** Records a hit if allowed. */
  hit(key: string, limit: number, windowMs: number): boolean {
    const now = this.now();
    if (now - this.#lastSweep > 60_000) this.sweep();
    const recent = (this.#hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) {
      this.#hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.#hits.set(key, recent);
    if (this.#hits.size > this.maxKeys) this.#hits.delete(this.#hits.keys().next().value as string);
    return true;
  }

  reset(key: string) {
    this.#hits.delete(key);
  }

  sweep(maxAgeMs = 15 * 60_000) {
    const now = this.now();
    this.#lastSweep = now;
    for (const [key, times] of this.#hits) if (!times.length || now - times[times.length - 1] > maxAgeMs) this.#hits.delete(key);
  }
}
