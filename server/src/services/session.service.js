import { env } from "../config/env.js";
import { prisma } from "../lib/prisma.js";
import { disconnectSessionSockets } from "../realtime/sessions.js";
import { deviceLabel } from "../utils/deviceLabel.js";
import { Errors } from "../utils/errors.js";
import { signSessionToken, verifySessionToken } from "../utils/jwt.js";
import { logError, securityEvent } from "../utils/securityLog.js";
import { USER_PUBLIC_SELECT } from "../utils/userView.js";

const TOUCH_INTERVAL_MS = 5 * 60_000;

/** Creates a device session and its signed token. Stores no token, UA string or IP. */
export async function createSession(userId, userAgent) {
  const expiresAt = new Date(Date.now() + env.sessionDays * 24 * 60 * 60 * 1000);
  const session = await prisma.session.create({
    data: { userId, deviceLabel: deviceLabel(userAgent), expiresAt },
    select: { id: true, expiresAt: true },
  });
  securityEvent("session_created", { userId, sessionId: session.id });
  return { session, token: signSessionToken(userId, session.id, session.expiresAt) };
}

/**
 * Resolves a session cookie to { user, session } or null.
 * Rejects V2 tokens, unknown/revoked/expired sessions, and sid/user mismatches.
 */
export async function resolveSession(token) {
  const claims = verifySessionToken(token);
  if (!claims) return null;
  const session = await prisma.session.findUnique({
    where: { id: claims.sessionId },
    select: { id: true, userId: true, expiresAt: true, revokedAt: true, lastSeenAt: true, user: { select: USER_PUBLIC_SELECT } },
  });
  const now = Date.now();
  if (!session || session.userId !== claims.userId || session.revokedAt || session.expiresAt.getTime() <= now) return null;

  if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    prisma.session
      .update({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } })
      .catch((err) => logError("session touch", err));
  }
  return {
    user: session.user,
    session: { id: session.id, expiresAt: Math.min(session.expiresAt.getTime(), claims.expiresAt) },
  };
}

export async function listSessions(userId, currentSessionId) {
  const sessions = await prisma.session.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: "desc" },
    select: { id: true, deviceLabel: true, createdAt: true, lastSeenAt: true, expiresAt: true },
  });
  return sessions.map((s) => ({ ...s, current: s.id === currentSessionId }));
}

/** Revokes one of the user's sessions and immediately disconnects its sockets. */
export async function revokeSession(userId, sessionId, reason = "revoked") {
  const { count } = await prisma.session.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw Errors.sessionNotFound();
  disconnectSessionSockets(sessionId, reason);
  securityEvent("session_revoked", { userId, sessionId, reason });
}

/** Revokes every other active session of the user. @returns number revoked */
export async function revokeOtherSessions(userId, currentSessionId) {
  const others = await prisma.session.findMany({
    where: { userId, revokedAt: null, id: { not: currentSessionId } },
    select: { id: true },
  });
  if (!others.length) return 0;
  await prisma.session.updateMany({
    where: { id: { in: others.map((s) => s.id) }, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  for (const { id } of others) disconnectSessionSockets(id, "revoked");
  securityEvent("sessions_revoked_others", { userId, sessionId: currentSessionId, count: others.length });
  return others.length;
}

/** Housekeeping: drop session rows that ended more than a day ago. */
export async function purgeEndedSessions() {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const { count } = await prisma.session.deleteMany({
    where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] },
  });
  return count;
}
