import type { Context } from "hono";
import type { Rule } from "../do/GuardDO";
import { Errors } from "../errors";
import { securityEvent } from "../securityLog";
import type { AppEnv } from "../context";

const MIN = 60_000;
const HOUR = 60 * MIN;

export const clientIp = (c: Context<AppEnv>) => c.req.header("cf-connecting-ip") ?? "unknown";

/** Request-counting limiters (every call counts). Same numbers as the previous express-rate-limit setup. */
export const LIMITERS = {
  signup: { limit: 10, windowMs: HOUR, message: "Too many accounts created from this network. Try again later." },
  createRoom: { limit: 30, windowMs: HOUR, message: "You've created a lot of rooms recently. Try again later." },
  adminAction: { limit: 60, windowMs: MIN, message: "Too many admin actions. Slow down and try again shortly." },
  profile: { limit: 60, windowMs: HOUR, message: "Too many profile changes. Try again later." },
  session: { limit: 30, windowMs: MIN, message: "Too many requests. Slow down and try again shortly." },
} as const;

/** Failure-counting limiters (only failed attempts count; a success never uses up budget). */
export const FAILURE_LIMITS = {
  loginIp: { limit: 40, windowMs: 15 * MIN, message: "Too many failed login attempts. Try again in 15 minutes." },
  loginUser: { limit: 10, windowMs: 15 * MIN, message: "Too many failed login attempts. Try again in 15 minutes." },
  joinUser: { limit: 10, windowMs: 15 * MIN, message: "Too many failed join attempts. Try again in 15 minutes." },
  joinIp: { limit: 30, windowMs: 15 * MIN, message: "Too many failed join attempts from this network. Try again in 15 minutes." },
  invite: { limit: 30, windowMs: 15 * MIN, message: "Too many invalid invite attempts. Try again in 15 minutes." },
} as const;

export type CountLimiter = keyof typeof LIMITERS;
export type FailureLimiter = keyof typeof FAILURE_LIMITS;

export const rule = (key: string, spec: { limit: number; windowMs: number }): Rule => ({ key, limit: spec.limit, windowMs: spec.windowMs });

/** Counts a request against one limiter; throws 429 when over the limit. */
export async function countLimit(c: Context<AppEnv>, name: CountLimiter, key: string) {
  const spec = LIMITERS[name];
  const blocked = await c.var.guard.hit([rule(`${name}:${key}`, spec)]);
  if (blocked !== -1) {
    securityEvent("rate_limited", { scope: "http", userId: c.var.user?.id ?? null });
    throw Errors.rateLimited(spec.message);
  }
}
