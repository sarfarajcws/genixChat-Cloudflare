import type { CheckResult, GuardDO, Rule } from "./do/GuardDO";
import { logError } from "./securityLog";

/**
 * Worker-side handle to the GuardDO. If the guard is unreachable the request proceeds ("fail
 * open"): a rate-limiter outage must not lock every user out of the app.
 */
export class GuardClient {
  #stub: DurableObjectStub<GuardDO>;

  constructor(
    ns: DurableObjectNamespace<GuardDO>,
    private enabled: boolean,
  ) {
    this.#stub = ns.get(ns.idFromName("global"));
  }

  /** Counts a request. Returns the index of the blocking rule, or -1 when allowed. */
  async hit(rules: Rule[]): Promise<number> {
    if (!this.enabled) return -1;
    try {
      return await this.#stub.hit(rules);
    } catch (err) {
      logError("guard hit", err);
      return -1;
    }
  }

  async check(rules: Rule[], account?: string): Promise<CheckResult> {
    if (!this.enabled) return { blocked: -1, waitMs: 0 };
    try {
      return await this.#stub.check(rules, account);
    } catch (err) {
      logError("guard check", err);
      return { blocked: -1, waitMs: 0 };
    }
  }

  async fail(rules: Rule[], account?: string): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.#stub.fail(rules, account);
    } catch (err) {
      logError("guard fail", err);
    }
  }

  async succeed(account: string): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.#stub.succeed(account);
    } catch (err) {
      logError("guard succeed", err);
    }
  }
}
