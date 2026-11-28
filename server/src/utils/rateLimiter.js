/**
 * Small in-memory sliding-window limiter (single instance; nothing persisted).
 * Keys are opaque strings such as "u:<userId>:message". Old keys are swept periodically.
 */
export class SlidingWindowLimiter {
  #hits = new Map(); // key -> number[] timestamps
  #maxKeys;

  constructor({ maxKeys = 100_000, now = () => Date.now() } = {}) {
    this.#maxKeys = maxKeys;
    this.now = now;
    const sweep = setInterval(() => this.sweep(), 60_000);
    sweep.unref?.();
  }

  /** Records a hit if allowed. @returns {boolean} */
  hit(key, limit, windowMs) {
    const now = this.now();
    const recent = (this.#hits.get(key) ?? []).filter((t) => now - t < windowMs);
    if (recent.length >= limit) {
      this.#hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.#hits.set(key, recent);
    if (this.#hits.size > this.#maxKeys) this.#hits.delete(this.#hits.keys().next().value);
    return true;
  }

  reset(key) {
    this.#hits.delete(key);
  }

  sweep(maxAgeMs = 15 * 60_000) {
    const now = this.now();
    for (const [key, times] of this.#hits) if (!times.length || now - times.at(-1) > maxAgeMs) this.#hits.delete(key);
  }
}
