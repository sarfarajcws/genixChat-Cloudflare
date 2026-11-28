import { securityEvent } from "../utils/securityLog.js";

/**
 * Per-account login throttle (in memory; complements the per-IP limiters).
 *
 * Keyed by the normalized username string whether or not the account exists, so a lockout
 * response looks identical for real and non-existent usernames (no enumeration).
 * After FREE_ATTEMPTS failures the account is locked with exponential backoff up to MAX_LOCK_MS.
 * A successful login resets it.
 */
const FREE_ATTEMPTS = 5;
const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;
const FORGET_AFTER_MS = 60 * 60_000;
const MAX_ENTRIES = 100_000;

export class AccountThrottle {
  #entries = new Map(); // key -> { fails, lockedUntil, lastFail }

  constructor(now = () => Date.now()) {
    this.now = now;
    const sweep = setInterval(() => this.sweep(), 10 * 60_000);
    sweep.unref?.();
  }

  /** @returns {number} ms until the account may try again (0 = allowed) */
  lockedFor(key) {
    const e = this.#entries.get(key);
    if (!e) return 0;
    return Math.max(0, e.lockedUntil - this.now());
  }

  recordFailure(key) {
    const now = this.now();
    let e = this.#entries.get(key);
    if (!e || now - e.lastFail > FORGET_AFTER_MS) e = { fails: 0, lockedUntil: 0, lastFail: now };
    e.fails += 1;
    e.lastFail = now;
    if (e.fails >= FREE_ATTEMPTS) {
      e.lockedUntil = now + Math.min(BASE_LOCK_MS * 2 ** (e.fails - FREE_ATTEMPTS), MAX_LOCK_MS);
      securityEvent("login_account_locked", { count: e.fails });
    }
    this.#entries.delete(key);
    this.#entries.set(key, e);
    if (this.#entries.size > MAX_ENTRIES) this.#entries.delete(this.#entries.keys().next().value);
  }

  recordSuccess(key) {
    this.#entries.delete(key);
  }

  sweep() {
    const now = this.now();
    for (const [key, e] of this.#entries) if (now - e.lastFail > FORGET_AFTER_MS && e.lockedUntil < now) this.#entries.delete(key);
  }

  reset() {
    this.#entries.clear();
  }
}

export const accountThrottle = new AccountThrottle();
