import { eq, sql } from "drizzle-orm";
import type { Deps } from "../deps";
import { users } from "../db/schema";
import { Errors } from "../errors";
import { validateAvatar } from "../lib/avatarImage";
import { USER_PUBLIC_COLUMNS, toPublicUser, toSelfUser } from "../lib/userView";

/** True when both users currently share at least one room (or are the same user). */
export async function canSeeUser(deps: Deps, viewerId: string, targetId: string): Promise<boolean> {
  if (viewerId === targetId) return true;
  const res = await deps.db.execute(sql`
    SELECT 1 FROM room_members a JOIN room_members b ON a.room_id = b.room_id
    WHERE a.user_id = ${viewerId}::uuid AND b.user_id = ${targetId}::uuid LIMIT 1`);
  return res.rows.length > 0;
}

export async function getPublicProfile(deps: Deps, viewerId: string, targetId: string) {
  if (!(await canSeeUser(deps, viewerId, targetId))) throw Errors.userNotFound();
  const [user] = await deps.db.select(USER_PUBLIC_COLUMNS).from(users).where(eq(users.id, targetId)).limit(1);
  if (!user) throw Errors.userNotFound();
  return toPublicUser(user);
}

export async function updateProfile(
  deps: Deps,
  userId: string,
  { displayName, avatarPreset }: { displayName?: string | null; avatarPreset?: string | null },
) {
  const data: Partial<typeof users.$inferInsert> = {};
  if (displayName !== undefined) data.displayName = displayName;
  if (avatarPreset !== undefined) data.avatarPreset = avatarPreset;
  const [user] = await deps.db.update(users).set(data).where(eq(users.id, userId)).returning(USER_PUBLIC_COLUMNS);
  return toSelfUser(user);
}

/** Stores a validated avatar image (<= 64 KB) in PostgreSQL. */
export async function setAvatarImage(deps: Deps, userId: string, bytes: Uint8Array, declaredType: string | undefined) {
  const { error, info } = validateAvatar(bytes, declaredType);
  if (error === "too_large") throw Errors.avatarTooLarge();
  if (error || !info) throw Errors.avatarInvalid(error);
  const [user] = await deps.db
    .update(users)
    .set({ avatarData: bytes, avatarMime: info.mime, avatarVersion: sql`${users.avatarVersion} + 1` })
    .where(eq(users.id, userId))
    .returning(USER_PUBLIC_COLUMNS);
  return toSelfUser(user);
}

export async function removeAvatarImage(deps: Deps, userId: string) {
  const [user] = await deps.db
    .update(users)
    .set({ avatarData: null, avatarMime: null, avatarVersion: sql`${users.avatarVersion} + 1` })
    .where(eq(users.id, userId))
    .returning(USER_PUBLIC_COLUMNS);
  return toSelfUser(user);
}

export async function getAvatarImage(deps: Deps, viewerId: string, targetId: string) {
  if (!(await canSeeUser(deps, viewerId, targetId))) throw Errors.userNotFound();
  const [user] = await deps.db
    .select({ avatarData: users.avatarData, avatarMime: users.avatarMime, avatarVersion: users.avatarVersion })
    .from(users)
    .where(eq(users.id, targetId))
    .limit(1);
  if (!user?.avatarData || !user.avatarMime) throw Errors.userNotFound();
  return { data: user.avatarData, mime: user.avatarMime, version: user.avatarVersion };
}
