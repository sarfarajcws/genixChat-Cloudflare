import { SESSION_COOKIE } from "../config/constants.js";
import * as authService from "../services/auth.service.js";
import * as sessionService from "../services/session.service.js";
import { clearSessionCookie, setSessionCookie } from "../utils/cookies.js";
import { toSelfUser } from "../utils/userView.js";

export async function signup(req, res) {
  const user = await authService.signup(req.valid.body);
  // Per product spec, signup does not sign the user in; they log in next.
  res.status(201).json({ user: { id: user.id, username: user.username } });
}

export async function login(req, res) {
  const user = await authService.login(req.valid.body);
  const { token } = await sessionService.createSession(user.id, req.get("user-agent"));
  setSessionCookie(res, token);
  res.json({ user });
}

/** Revokes the current device's session (not just the cookie) and disconnects its sockets. */
export async function logout(req, res) {
  const resolved = await sessionService.resolveSession(req.cookies?.[SESSION_COOKIE]);
  if (resolved) {
    await sessionService.revokeSession(resolved.user.id, resolved.session.id, "logout").catch(() => {});
  }
  clearSessionCookie(res);
  res.status(204).end();
}

export async function me(req, res) {
  res.json({ user: toSelfUser(req.user), session: { id: req.session.id, expiresAt: new Date(req.session.expiresAt) } });
}
