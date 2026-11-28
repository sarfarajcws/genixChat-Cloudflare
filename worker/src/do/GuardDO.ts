import { DurableObject } from "cloudflare:workers";
import { securityEvent } from "../securityLog";
import type { Env } from "../types";

export interface Rule {
  /** Opaque key such as "ip:1.2.3.4" or "u:<userId>:join". Hashed before it is stored. */
  key: string;
  limit: number;
  windowMs: number;
}

export interface CheckResult {
  /** Index of the first rule that is over its limit, -1 when none, -2 when the account is locked. */
  blocked: number;
  /** Milliseconds until the account may try again (only with blocked === -2). */
  waitMs: number;
}

// Per-account login lockout: exponential backoff after repeated failures (unchanged from V3).
const FREE_ATTEMPTS = 5;
const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;
const FORGET_AFTER_MS = 60 * 60_000;
const MAX_ENTRIES = 20_000;
const FLUSH_DELAY_MS = 5_000;

interface AccountEntry {
  fails: number;
  lockedUntil: number;
  lastFail: number;
}

interface Snapshot {
  failures: [string, number[]][];
  accounts: [string, AccountEntry][];
}

async function digest(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf).subarray(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Rate-limit and brute-force state shared by every Worker isolate (plain Worker memory is
 * per-isolate, so it can't enforce a limit on its own).
 *
 *  - `hit` rules count every request and live in memory only (short windows, harmless to lose).
 *  - failure rules and account lockouts must survive this object being evicted, otherwise an
 *    attacker could simply wait for an eviction to reset a lockout. They are snapshotted to this
 *    object's own storage (one write every few seconds at most), under SHA-256 digests of the keys
 *    so no IP address or username is kept in the clear. No chat data is ever involved.
 */
export class GuardDO extends DurableObject<Env> {
  #hits = new Map<string, number[]>();
  #failures = new Map<string, number[]>();
  #accounts = new Map<string, AccountEntry>();
  #flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      try {
        const saved = await ctx.storage.get<Snapshot>("state");
        const now = Date.now();
        for (const [k, v] of saved?.failures ?? []) this.#failures.set(k, v.filter((t) => now - t < 60 * 60_000));
        for (const [k, v] of saved?.accounts ?? []) this.#accounts.set(k, v);
        this.#sweep(now);
      } catch {
        // Storage trouble must never take rate limiting down; continue with empty state.
      }
    });
  }

  /** Counts every call (not only failures). Returns the index of the rule that blocks, or -1 and records the hit. */
  async hit(rules: Rule[]): Promise<number> {
    const keys = await Promise.all(rules.map((r) => digest(r.key)));
    const now = this.#now();
    const recent = rules.map((r, i) => (this.#hits.get(keys[i]) ?? []).filter((t) => now - t < r.windowMs));
    const blocked = rules.findIndex((r, i) => recent[i].length >= r.limit);
    if (blocked !== -1) {
      rules.forEach((_, i) => this.#hits.set(keys[i], recent[i]));
      return blocked;
    }
    rules.forEach((_, i) => {
      recent[i].push(now);
      this.#hits.set(keys[i], recent[i]);
    });
    if (this.#hits.size > MAX_ENTRIES) this.#sweepHits(now);
    return -1;
  }

  /** Read-only check of failure-based rules plus the optional per-account lockout. */
  async check(rules: Rule[], account?: string): Promise<CheckResult> {
    const accountKey = account ? await digest(`acct:${account}`) : null;
    const keys = await Promise.all(rules.map((r) => digest(r.key)));
    const now = this.#now();
    if (accountKey) {
      const e = this.#accounts.get(accountKey);
      const wait = e ? Math.max(0, e.lockedUntil - now) : 0;
      if (wait > 0) return { blocked: -2, waitMs: wait };
    }
    const blocked = rules.findIndex((r, i) => (this.#failures.get(keys[i]) ?? []).filter((t) => now - t < r.windowMs).length >= r.limit);
    return { blocked, waitMs: 0 };
  }

  /** Records one failed attempt against every rule (and the account lockout counter). */
  async fail(rules: Rule[], account?: string): Promise<void> {
    const accountKey = account ? await digest(`acct:${account}`) : null;
    const keys = await Promise.all(rules.map((r) => digest(r.key)));
    const now = this.#now();
    rules.forEach((r, i) => {
      const recent = (this.#failures.get(keys[i]) ?? []).filter((t) => now - t < r.windowMs);
      recent.push(now);
      this.#failures.set(keys[i], recent);
    });
    if (accountKey) {
      let e = this.#accounts.get(accountKey);
      if (!e || now - e.lastFail > FORGET_AFTER_MS) e = { fails: 0, lockedUntil: 0, lastFail: now };
      e.fails += 1;
      e.lastFail = now;
      if (e.fails >= FREE_ATTEMPTS) {
        e.lockedUntil = now + Math.min(BASE_LOCK_MS * 2 ** (e.fails - FREE_ATTEMPTS), MAX_LOCK_MS);
        securityEvent("login_account_locked", { count: e.fails });
      }
      this.#accounts.delete(accountKey);
      this.#accounts.set(accountKey, e);
    }
    if (this.#failures.size + this.#accounts.size > MAX_ENTRIES) this.#sweep(now);
    this.#scheduleFlush();
  }

  /** A successful login clears that account's failure streak. */
  async succeed(account: string): Promise<void> {
    if (this.#accounts.delete(await digest(`acct:${account}`))) this.#scheduleFlush();
  }

  /** Test helper: forget everything. */
  async reset(): Promise<void> {
    this.#hits.clear();
    this.#failures.clear();
    this.#accounts.clear();
    await this.ctx.storage.delete("state");
  }

  #now() {
    return Date.now();
  }

  #sweepHits(now: number) {
    for (const [k, times] of this.#hits) if (!times.length || now - times[times.length - 1] > 60 * 60_000) this.#hits.delete(k);
    while (this.#hits.size > MAX_ENTRIES) this.#hits.delete(this.#hits.keys().next().value as string);
  }

  #sweep(now: number) {
    for (const [k, times] of this.#failures) if (!times.length || now - times[times.length - 1] > 60 * 60_000) this.#failures.delete(k);
    for (const [k, e] of this.#accounts) if (now - e.lastFail > FORGET_AFTER_MS && e.lockedUntil < now) this.#accounts.delete(k);
    while (this.#failures.size > MAX_ENTRIES) this.#failures.delete(this.#failures.keys().next().value as string);
    while (this.#accounts.size > MAX_ENTRIES) this.#accounts.delete(this.#accounts.keys().next().value as string);
  }

  #scheduleFlush() {
    if (this.#flushTimer) return;
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = null;
      this.#sweep(Date.now());
      const snapshot: Snapshot = { failures: [...this.#failures], accounts: [...this.#accounts] };
      // Best effort: if storage is unavailable or over quota, limits keep working from memory.
      this.ctx.storage.put("state", snapshot).catch(() => {});
    }, FLUSH_DELAY_MS);
  }
}
