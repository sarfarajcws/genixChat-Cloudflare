import { SESSION_COOKIE } from "../config/constants.js";
import { resolveSession } from "../services/session.service.js";
import { Errors } from "../utils/errors.js";

/**
 * Resolves the session cookie to { user, session }. Identity always comes from the server
 * (a valid, unrevoked sessions row), never from the client.
 */
export const resolveUserFromToken = (token) => resolveSession(token);

export async function requireAuth(req, _res, next) {
  const resolved = await resolveSession(req.cookies?.[SESSION_COOKIE]);
  if (!resolved) throw Errors.unauthorized(req.cookies?.[SESSION_COOKIE] ? "Your session has ended. Log in again." : undefined);
  req.user = resolved.user;
  req.session = resolved.session;
  next();
}
