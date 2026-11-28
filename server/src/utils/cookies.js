import { env } from "../config/env.js";
import { SESSION_COOKIE } from "../config/constants.js";

const baseOptions = () => ({
  httpOnly: true,
  secure: env.cookieSecure,
  sameSite: env.cookieSameSite,
  path: "/",
});

export function setSessionCookie(res, token) {
  res.cookie(SESSION_COOKIE, token, { ...baseOptions(), maxAge: env.sessionDays * 24 * 60 * 60 * 1000 });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, baseOptions());
}
