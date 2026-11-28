import { and, desc, eq, gt, inArray, isNull, lt, ne, or } from "drizzle-orm";
import type { Deps } from "../deps";
import { sessions, users } from "../db/schema";
import { deviceLabel } from "../lib/deviceLabel";
import { signSessionToken, verifySessionToken } from "../lib/jwt";
import { USER_PUBLIC_COLUMNS, type PublicUserRow } from "../lib/userView";
import { Errors } from "../errors";
import { logError, securityEvent } from "../securityLog";

const TOUCH_INTERVAL_MS = 5 * 60_000;

/** Creates a device session and its signed token. Stores no token, UA string or IP. */
export async function createSession(deps: Deps, userId: string, userAgent: string | null | undefined) {
  const expiresAt = new Date(Date.now() + deps.cfg.sessionDays * 24 * 60 * 60 * 1000);
  const [session] = await deps.db
    .insert(sessions)
    .values({ userId, deviceLabel: deviceLabel(userAgent), expiresAt })
    .returning({ id: sessions.id, expiresAt: sessions.expiresAt });
  securityEvent("session_created", { userId, sessionId: session.id });
  return { session, token: await signSessionToken(deps.cfg.jwtSecret, userId, session.id, session.expiresAt) };
}

export interface ResolvedSession {
  user: PublicUserRow;
  session: { id: string; expiresAt: number };
}

/**
 * Resolves a session cookie to { user, session } or null.
 * Rejects old (pre-V3) tokens, unknown/revoked/expired sessions and sid/user mismatches.
 */
export async function resolveSession(deps: Deps, token: unknown): Promise<ResolvedSession | null> {
  const claims = await verifySessionToken(deps.cfg.jwtSecret, token);
  if (!claims) return null;
  const [row] = await deps.db
    .select({
      id: sessions.id,
      userId: sessions.userId,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
      lastSeenAt: sessions.lastSeenAt,
      user: USER_PUBLIC_COLUMNS,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, claims.sessionId))
    .limit(1);
  const now = Date.now();
  if (!row || row.userId !== claims.userId || row.revokedAt || row.expiresAt.getTime() <= now) return null;

  if (now - row.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    deps.waitUntil(
      (async () => {
        await deps.db.update(sessions).set({ lastSeenAt: new Date(now) }).where(eq(sessions.id, row.id));
      })().catch((err) => logError("session touch", err)),
    );
  }
  return { user: row.user, session: { id: row.id, expiresAt: Math.min(row.expiresAt.getTime(), claims.expiresAt) } };
}

export async function listSessions(deps: Deps, userId: string, currentSessionId: string) {
  const rows = await deps.db
    .select({
      id: sessions.id,
      deviceLabel: sessions.deviceLabel,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
    .orderBy(desc(sessions.lastSeenAt));
  return rows.map((s) => ({ ...s, current: s.id === currentSessionId }));
}

/** Revokes one of the user's sessions. The caller then disconnects that session's sockets via the hub. */
export async function revokeSession(deps: Deps, userId: string, sessionId: string, reason = "revoked") {
  const rows = await deps.db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  if (rows.length === 0) throw Errors.sessionNotFound();
  securityEvent("session_revoked", { userId, sessionId, reason });
}

/** Revokes every other active session of the user. @returns the revoked session ids */
export async function revokeOtherSessions(deps: Deps, userId: string, currentSessionId: string): Promise<string[]> {
  const others = await deps.db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), ne(sessions.id, currentSessionId)));
  if (!others.length) return [];
  const ids = others.map((s) => s.id);
  await deps.db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(inArray(sessions.id, ids), isNull(sessions.revokedAt)));
  securityEvent("sessions_revoked_others", { userId, sessionId: currentSessionId, count: ids.length });
  return ids;
}

/** Housekeeping: drop session rows that ended more than a day ago. Run by the daily cron trigger. */
export async function purgeEndedSessions(deps: Deps): Promise<number> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const rows = await deps.db
    .delete(sessions)
    .where(or(lt(sessions.expiresAt, cutoff), lt(sessions.revokedAt, cutoff)))
    .returning({ id: sessions.id });
  return rows.length;
}
