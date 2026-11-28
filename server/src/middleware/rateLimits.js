import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import { env } from "../config/env.js";
import { securityEvent } from "../utils/securityLog.js";

const handler = (message) => (req, res) => {
  securityEvent("rate_limited", { scope: "http", userId: req.user?.id ?? null });
  res.status(429).json({ error: { code: "RATE_LIMITED", message } });
};

// Test runs share one IP; each test that needs a limiter opts in via GENIX_TEST_RATE_LIMITS.
const base = {
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: () => env.isTest && process.env.GENIX_TEST_RATE_LIMITS !== "on",
};

const ipKey = (req) => ipKeyGenerator(req.ip ?? "unknown");
const userKey = (req) => (req.user ? `u:${req.user.id}` : ipKey(req));

/** Broad per-IP ceiling for the whole API. */
export const apiLimiter = rateLimit({
  ...base,
  windowMs: 60_000,
  limit: 300,
  keyGenerator: ipKey,
  handler: handler("Too many requests. Slow down and try again shortly."),
});

/** Failed logins, per IP + username. Successful logins don't count. (Per-account lockout: middleware/bruteForce.js) */
export const loginLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60_000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `${ipKey(req)}:${String(req.body?.username ?? "").trim().toLowerCase().slice(0, 24)}`,
  handler: handler("Too many failed login attempts. Try again in 15 minutes."),
});

/** Failed logins per IP across all usernames. */
export const loginIpLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60_000,
  limit: 40,
  skipSuccessfulRequests: true,
  keyGenerator: ipKey,
  handler: handler("Too many failed login attempts. Try again in 15 minutes."),
});

export const signupLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60_000,
  limit: 10,
  keyGenerator: ipKey,
  handler: handler("Too many accounts created from this network. Try again later."),
});

/**
 * Room passwords are 6 digits, so failed join attempts are tightly limited
 * per user and per IP to make guessing impractical.
 */
export const joinUserLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60_000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: userKey,
  handler: handler("Too many failed join attempts. Try again in 15 minutes."),
});

export const joinIpLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60_000,
  limit: 30,
  skipSuccessfulRequests: true,
  keyGenerator: ipKey,
  handler: handler("Too many failed join attempts from this network. Try again in 15 minutes."),
});

/** Invite previews/redemptions that fail (bad, expired, revoked tokens). */
export const inviteLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60_000,
  limit: 30,
  skipSuccessfulRequests: true,
  keyGenerator: userKey,
  handler: handler("Too many invalid invite attempts. Try again in 15 minutes."),
});

export const createRoomLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60_000,
  limit: 30,
  keyGenerator: userKey,
  handler: handler("You've created a lot of rooms recently. Try again later."),
});

export const adminActionLimiter = rateLimit({
  ...base,
  windowMs: 60_000,
  limit: 60,
  keyGenerator: userKey,
  handler: handler("Too many admin actions. Slow down and try again shortly."),
});

export const profileLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60_000,
  limit: 60,
  keyGenerator: userKey,
  handler: handler("Too many profile changes. Try again later."),
});

export const sessionLimiter = rateLimit({
  ...base,
  windowMs: 60_000,
  limit: 30,
  keyGenerator: userKey,
  handler: handler("Too many requests. Slow down and try again shortly."),
});
