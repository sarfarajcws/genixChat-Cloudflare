import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { SESSION_COOKIE } from "../constants";
import { clearSessionCookie, readJson, requireAuth, setSessionCookie, type AppEnv } from "../context";
import { AppError, Errors } from "../errors";
import { toSelfUser } from "../lib/userView";
import { FAILURE_LIMITS, clientIp, countLimit, rule } from "../middleware/limits";
import * as authService from "../services/auth.service";
import * as sessionService from "../services/session.service";
import { loginSchema, signupSchema } from "../validation/schemas";
import { parseOrThrow } from "../validation/validate";

export const authRoutes = new Hono<AppEnv>();

authRoutes.post("/signup", async (c) => {
  await countLimit(c, "signup", clientIp(c));
  const body = parseOrThrow(signupSchema, await readJson(c));
  const user = await authService.signup(c.var.deps, body);
  // Per product spec, signup does not sign the user in; they log in next.
  return c.json({ user: { id: user.id, username: user.username } }, 201);
});

const lockMessage = (ms: number) => {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return `Too many failed attempts for this account. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
};

authRoutes.post("/login", async (c) => {
  const raw = (await readJson(c)) as { username?: unknown };
  const ip = clientIp(c);
  // Keyed by the normalized username whether or not the account exists (no enumeration).
  const name = String(raw?.username ?? "").trim().toLowerCase().slice(0, 24);
  const rules = [rule(`login-ip:${ip}`, FAILURE_LIMITS.loginIp), rule(`login-user:${ip}:${name}`, FAILURE_LIMITS.loginUser)];

  const check = await c.var.guard.check(rules, name);
  if (check.blocked === -2) throw Errors.rateLimited(lockMessage(check.waitMs));
  if (check.blocked === 0) throw Errors.rateLimited(FAILURE_LIMITS.loginIp.message);
  if (check.blocked === 1) throw Errors.rateLimited(FAILURE_LIMITS.loginUser.message);

  let user;
  try {
    const credentials = parseOrThrow(loginSchema, raw);
    user = await authService.verifyCredentials(c.var.deps, credentials);
    if (!user) throw Errors.invalidCredentials();
  } catch (err) {
    if (err instanceof AppError) await c.var.guard.fail(rules, err.code === "INVALID_CREDENTIALS" ? name : undefined);
    throw err;
  }
  await c.var.guard.succeed(name);

  const { token } = await sessionService.createSession(c.var.deps, user.id, c.req.header("user-agent"));
  setSessionCookie(c, token);
  return c.json({ user });
});

/** Revokes the current device's session (not just the cookie) and disconnects its sockets. */
authRoutes.post("/logout", async (c) => {
  const resolved = await sessionService.resolveSession(c.var.deps, getCookie(c, SESSION_COOKIE)).catch(() => null);
  if (resolved) {
    await sessionService.revokeSession(c.var.deps, resolved.user.id, resolved.session.id, "logout").catch(() => {});
    await c.var.hub.disconnectSessions([resolved.session.id], "logout");
  }
  clearSessionCookie(c);
  return c.body(null, 204);
});

authRoutes.get("/me", requireAuth, (c) =>
  c.json({ user: toSelfUser(c.var.user), session: { id: c.var.session.id, expiresAt: new Date(c.var.session.expiresAt) } }),
);
