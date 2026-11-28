import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { NO_PRESENCE, type Deps, type PresenceMap, type PresenceSnapshot, type RoomLite } from "../deps";
import { isUniqueViolation } from "../db/client";
import { roomBans, roomMembers, rooms, users } from "../db/schema";
import { Errors } from "../errors";
import { generateRoomCode } from "../lib/tokens";
import { USER_PUBLIC_COLUMNS, toPublicUser } from "../lib/userView";

/** Internal columns. `passwordHash` is used only to compute `hasPassword` and is never serialized. */
export const ROOM_COLUMNS = {
  id: rooms.id,
  code: rooms.code,
  name: rooms.name,
  maxUsers: rooms.maxUsers,
  ownerId: rooms.ownerId,
  createdAt: rooms.createdAt,
  messageTtlSeconds: rooms.messageTtlSeconds,
  inviteOnly: rooms.inviteOnly,
  passwordHash: rooms.passwordHash,
};

export type RoomRow = {
  id: string;
  code: string;
  name: string;
  maxUsers: number;
  ownerId: string;
  createdAt: Date;
  messageTtlSeconds: number | null;
  inviteOnly: boolean;
  passwordHash: string | null;
};

/** The part of a room that is safe to hand to the realtime hub. */
export const toRoomLite = (room: RoomRow): RoomLite => ({
  id: room.id,
  code: room.code,
  name: room.name,
  maxUsers: room.maxUsers,
  ownerId: room.ownerId,
  messageTtlSeconds: room.messageTtlSeconds ?? null,
  inviteOnly: Boolean(room.inviteOnly),
});

/**
 * Capacity model: the room's admin seat is always reserved.
 * Other users may join while (non-admin members) < maxUsers - 1, and the admin can always
 * come back. Total membership therefore never exceeds maxUsers, and the room can never
 * fill up in a way that locks its creator out. Capacity counts unique users (membership
 * rows), not devices or sockets.
 */
export async function findRoomByCode(deps: Deps, code: string): Promise<RoomRow> {
  const [room] = await deps.db.select(ROOM_COLUMNS).from(rooms).where(eq(rooms.code, code)).limit(1);
  if (!room) throw Errors.roomNotFound();
  return room;
}

/** Loads a room and asserts the user currently belongs to it (one query). */
export async function requireMembership(deps: Deps, code: string, userId: string): Promise<RoomRow> {
  const [row] = await deps.db
    .select({
      ...ROOM_COLUMNS,
      isMember: sql<boolean>`exists (select 1 from room_members m where m.room_id = ${rooms.id} and m.user_id = ${userId}::uuid)`,
      isBanned: sql<boolean>`exists (select 1 from room_bans b where b.room_id = ${rooms.id} and b.user_id = ${userId}::uuid)`,
    })
    .from(rooms)
    .where(eq(rooms.code, code))
    .limit(1);
  if (!row) throw Errors.roomNotFound();
  const { isMember, isBanned, ...room } = row;
  if (!isMember) throw isBanned ? Errors.banned() : Errors.notMember();
  return room;
}

/** Admin = the room's creator, and only while they are a current member. Never trusts the client. */
export async function requireAdmin(deps: Deps, code: string, userId: string): Promise<RoomRow> {
  const room = await requireMembership(deps, code, userId);
  if (room.ownerId !== userId) throw Errors.notAdmin();
  return room;
}

export const toRoomSummary = (room: RoomRow, userId: string, memberCount: number, onlineCount: number) => {
  const isAdmin = room.ownerId === userId;
  return {
    id: room.id,
    code: room.code,
    name: room.name,
    maxUsers: room.maxUsers,
    memberCount,
    onlineCount,
    isAdmin,
    messageTtlSeconds: room.messageTtlSeconds ?? null,
    inviteOnly: Boolean(room.inviteOnly),
    ...(isAdmin ? { hasPassword: Boolean(room.passwordHash) } : {}),
    createdAt: room.createdAt,
  };
};

export async function countMembers(deps: Deps, roomId: string): Promise<number> {
  const [row] = await deps.db.select({ n: count() }).from(roomMembers).where(eq(roomMembers.roomId, roomId));
  return row?.n ?? 0;
}

export async function listRoomsForUser(deps: Deps, userId: string, getPresence: (roomIds: string[]) => Promise<PresenceMap>) {
  const rows = await deps.db
    .select({
      ...ROOM_COLUMNS,
      joinedAt: roomMembers.joinedAt,
      memberCount: sql<number>`(select count(*)::int from room_members m where m.room_id = ${rooms.id})`,
    })
    .from(roomMembers)
    .innerJoin(rooms, eq(rooms.id, roomMembers.roomId))
    .where(eq(roomMembers.userId, userId))
    .orderBy(desc(roomMembers.joinedAt));
  const presence = rows.length ? await getPresence(rows.map((r) => r.id)) : {};
  return rows.map(({ joinedAt, memberCount, ...room }) => ({
    ...toRoomSummary(room, userId, Number(memberCount), (presence[room.id] ?? NO_PRESENCE).onlineCount),
    joinedAt,
  }));
}

export async function createRoom(
  deps: Deps,
  userId: string,
  input: { name: string; maxUsers: number; password?: string; inviteOnly: boolean; messageTtlSeconds: number | null },
) {
  const passwordHash = input.password ? await deps.passwords.hash("room", input.password) : null;

  // 900k possible codes; retry on the rare collision.
  for (let attempt = 0; attempt < 10; attempt++) {
    const id = crypto.randomUUID();
    try {
      // One batch = one transaction: the room and its owner membership appear together or not at all.
      const [created] = await deps.db.batch([
        deps.db
          .insert(rooms)
          .values({
            id,
            code: generateRoomCode(),
            name: input.name,
            maxUsers: input.maxUsers,
            passwordHash,
            inviteOnly: input.inviteOnly,
            messageTtlSeconds: input.messageTtlSeconds,
            ownerId: userId,
          })
          .returning(ROOM_COLUMNS),
        deps.db.insert(roomMembers).values({ roomId: id, userId }),
      ]);
      return toRoomSummary(created[0], userId, 1, 0);
    } catch (err) {
      if (isUniqueViolation(err)) continue;
      throw err;
    }
  }
  throw new Error("Could not allocate a unique Room ID");
}

/**
 * Adds a member atomically. The room row is locked first, and the insert then re-checks
 * membership, bans and capacity against fresh data, so concurrent joins can't exceed capacity.
 * @returns joined=false when the user was already a member.
 */
export async function addMember(deps: Deps, roomId: string, userId: string): Promise<{ joined: boolean }> {
  const now = new Date().toISOString();
  let inserted: number;
  try {
    const [, result] = await deps.db.batch([
      deps.db.execute(sql`SELECT id FROM rooms WHERE id = ${roomId}::uuid FOR UPDATE`),
      deps.db.execute(sql`
        INSERT INTO room_members (room_id, user_id, joined_at)
        SELECT r.id, ${userId}::uuid, ${now}::timestamp FROM rooms r
        WHERE r.id = ${roomId}::uuid
          AND NOT EXISTS (SELECT 1 FROM room_members m WHERE m.room_id = r.id AND m.user_id = ${userId}::uuid)
          AND NOT EXISTS (SELECT 1 FROM room_bans b WHERE b.room_id = r.id AND b.user_id = ${userId}::uuid)
          AND (
            r.owner_id = ${userId}::uuid
            OR (SELECT count(*) FROM room_members m WHERE m.room_id = r.id AND m.user_id <> r.owner_id) < r.max_users - 1
          )
        RETURNING 1`),
    ]);
    inserted = result.rowCount ?? result.rows.length;
  } catch (err) {
    if ((err as { code?: string; cause?: { code?: string } })?.code === "23503" || (err as { cause?: { code?: string } })?.cause?.code === "23503") {
      throw Errors.roomNotFound(); // room deleted while joining
    }
    throw err;
  }
  if (inserted > 0) return { joined: true };
  return explainRefusedJoin(deps, roomId, userId);
}

/** After a refused insert, work out why: already a member (fine), banned, or full. */
export async function explainRefusedJoin(deps: Deps, roomId: string, userId: string): Promise<{ joined: false }> {
  const [member] = await deps.db
    .select({ userId: roomMembers.userId })
    .from(roomMembers)
    .where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, userId)))
    .limit(1);
  if (member) return { joined: false };
  const [ban] = await deps.db
    .select({ userId: roomBans.userId })
    .from(roomBans)
    .where(and(eq(roomBans.roomId, roomId), eq(roomBans.userId, userId)))
    .limit(1);
  if (ban) throw Errors.banned();
  const [room] = await deps.db.select({ id: rooms.id }).from(rooms).where(eq(rooms.id, roomId)).limit(1);
  if (!room) throw Errors.roomNotFound();
  throw Errors.roomFull();
}

/**
 * Joins a room with Room ID + password. Idempotent for existing members.
 * Invite-only rooms don't accept the password; they need an invite.
 */
export async function joinRoom(deps: Deps, userId: string, { code, password }: { code: string; password: string }) {
  const room = await findRoomByCode(deps, code);
  if (room.inviteOnly || !room.passwordHash) throw Errors.inviteRequired();

  const passwordOk = await deps.passwords.verify("room", room.passwordHash, password);
  if (!passwordOk) throw Errors.invalidRoomPassword();

  const result = await addMember(deps, room.id, userId);
  const memberCount = await countMembers(deps, room.id);
  return { room, memberCount, joined: result.joined };
}

export interface MemberView {
  userId: string;
  username: string;
  displayName: string | null;
  avatar: ReturnType<typeof toPublicUser>["avatar"];
  memberSince: string;
  isAdmin: boolean;
  online: boolean;
  status: "online" | "away" | "offline";
  joinedAt: Date;
}

export async function listMembers(deps: Deps, room: { id: string; ownerId: string }, presence: PresenceSnapshot = NO_PRESENCE): Promise<MemberView[]> {
  const rows = await deps.db
    .select({ joinedAt: roomMembers.joinedAt, user: USER_PUBLIC_COLUMNS })
    .from(roomMembers)
    .innerJoin(users, eq(users.id, roomMembers.userId))
    .where(eq(roomMembers.roomId, room.id))
    .orderBy(asc(roomMembers.joinedAt));
  return rows.map(({ user, joinedAt }) => {
    const status = (presence.statuses[user.id] ?? "offline") as "online" | "away" | "offline";
    const pub = toPublicUser(user);
    return {
      userId: user.id,
      username: pub.username,
      displayName: pub.displayName,
      avatar: pub.avatar,
      memberSince: pub.memberSince,
      isAdmin: user.id === room.ownerId,
      online: status !== "offline",
      status,
      joinedAt,
    };
  });
}

export async function getRoomDetails(deps: Deps, code: string, userId: string, getPresence: (roomIds: string[]) => Promise<PresenceMap>) {
  const room = await requireMembership(deps, code, userId);
  const presence = (await getPresence([room.id]))[room.id] ?? NO_PRESENCE;
  const members = await listMembers(deps, room, presence);
  return {
    room: {
      ...toRoomSummary(room, userId, members.length, presence.onlineCount),
      adminPresent: members.some((m) => m.isAdmin),
    },
    members,
  };
}

/** Admin-only settings. Room ID and ownership are immutable. */
export async function updateSettings(
  deps: Deps,
  code: string,
  adminId: string,
  input: { name?: string; maxUsers?: number; messageTtlSeconds?: number | null; password?: string; inviteOnly?: boolean },
) {
  const room = await requireAdmin(deps, code, adminId);
  const data: Partial<typeof rooms.$inferInsert> = {};
  const changes: string[] = [];

  if (input.name !== undefined && input.name !== room.name) {
    data.name = input.name;
    changes.push("name");
  }
  if (input.maxUsers !== undefined && input.maxUsers !== room.maxUsers) {
    const members = await countMembers(deps, room.id);
    if (input.maxUsers < members) throw Errors.capacityBelowMembers(members);
    data.maxUsers = input.maxUsers;
    changes.push("maxUsers");
  }
  if (input.messageTtlSeconds !== undefined && input.messageTtlSeconds !== room.messageTtlSeconds) {
    data.messageTtlSeconds = input.messageTtlSeconds;
    changes.push("messageTtlSeconds");
  }
  if (input.password !== undefined) {
    data.passwordHash = await deps.passwords.hash("room", input.password);
    changes.push("password");
  }
  if (input.inviteOnly !== undefined && input.inviteOnly !== room.inviteOnly) {
    if (!input.inviteOnly && !room.passwordHash && input.password === undefined) throw Errors.passwordRequired();
    data.inviteOnly = input.inviteOnly;
    changes.push("inviteOnly");
  }

  if (!changes.length) return { room, changes };
  const [updated] = await deps.db.update(rooms).set(data).where(eq(rooms.id, room.id)).returning(ROOM_COLUMNS);
  return { room: updated, changes };
}

/** Leaving deletes membership. The admin may leave too; the room and ownership remain. */
export async function leaveRoom(deps: Deps, code: string, userId: string) {
  const room = await requireMembership(deps, code, userId);
  await deps.db.delete(roomMembers).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, userId)));
  return room;
}

async function loadTarget(deps: Deps, room: RoomRow, adminId: string, targetUserId: string) {
  if (targetUserId === adminId) throw Errors.cannotTargetSelf();
  if (targetUserId === room.ownerId) throw Errors.cannotTargetAdmin();
  const [target] = await deps.db
    .select({ id: users.id, username: users.username, displayName: users.displayName })
    .from(users)
    .where(eq(users.id, targetUserId))
    .limit(1);
  if (!target) throw Errors.userNotFound();
  return target;
}

export async function kickMember(deps: Deps, code: string, adminId: string, targetUserId: string) {
  const room = await requireAdmin(deps, code, adminId);
  const target = await loadTarget(deps, room, adminId, targetUserId);
  const removed = await deps.db
    .delete(roomMembers)
    .where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, target.id)))
    .returning({ userId: roomMembers.userId });
  if (removed.length === 0) throw Errors.userNotFound();
  return { room, target };
}

export async function banMember(deps: Deps, code: string, adminId: string, targetUserId: string) {
  const room = await requireAdmin(deps, code, adminId);
  const target = await loadTarget(deps, room, adminId, targetUserId);
  const [membership] = await deps.db
    .select({ userId: roomMembers.userId })
    .from(roomMembers)
    .where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, target.id)))
    .limit(1);
  if (!membership) throw Errors.userNotFound();

  await deps.db.batch([
    deps.db.delete(roomMembers).where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, target.id))),
    deps.db.insert(roomBans).values({ roomId: room.id, userId: target.id }).onConflictDoNothing(),
  ]);
  return { room, target };
}

export async function unbanMember(deps: Deps, code: string, adminId: string, targetUserId: string) {
  const room = await requireAdmin(deps, code, adminId);
  const [ban] = await deps.db
    .select({ id: users.id, username: users.username, displayName: users.displayName })
    .from(roomBans)
    .innerJoin(users, eq(users.id, roomBans.userId))
    .where(and(eq(roomBans.roomId, room.id), eq(roomBans.userId, targetUserId)))
    .limit(1);
  if (!ban) throw Errors.notBanned();
  await deps.db.delete(roomBans).where(and(eq(roomBans.roomId, room.id), eq(roomBans.userId, targetUserId)));
  return { room, target: ban };
}

export async function listBans(deps: Deps, code: string, adminId: string) {
  const room = await requireAdmin(deps, code, adminId);
  const rows = await deps.db
    .select({ bannedAt: roomBans.bannedAt, user: USER_PUBLIC_COLUMNS })
    .from(roomBans)
    .innerJoin(users, eq(users.id, roomBans.userId))
    .where(eq(roomBans.roomId, room.id))
    .orderBy(desc(roomBans.bannedAt));
  return rows.map(({ user, bannedAt }) => ({
    userId: user.id,
    username: user.username,
    displayName: user.displayName ?? null,
    avatar: toPublicUser(user).avatar,
    bannedAt,
  }));
}

/** Permanently deletes the room; memberships, bans and invites cascade. Returns affected user IDs. */
export async function deleteRoom(deps: Deps, code: string, adminId: string) {
  const room = await requireAdmin(deps, code, adminId);
  const members = await deps.db.select({ userId: roomMembers.userId }).from(roomMembers).where(eq(roomMembers.roomId, room.id));
  await deps.db.delete(rooms).where(eq(rooms.id, room.id));
  return { room, memberIds: members.map((m) => m.userId) };
}

/** Room ids the user belongs to (for fan-out of profile changes). */
export async function roomIdsForUser(deps: Deps, userId: string): Promise<string[]> {
  const rows = await deps.db.select({ roomId: roomMembers.roomId }).from(roomMembers).where(eq(roomMembers.userId, userId));
  return rows.map((r) => r.roomId);
}

