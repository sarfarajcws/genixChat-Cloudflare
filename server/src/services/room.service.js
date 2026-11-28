import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { runtimeManager } from "../realtime/runtime/RoomRuntimeManager.js";
import { Errors } from "../utils/errors.js";
import { hashRoomPassword, verifyRoomPassword } from "../utils/passwords.js";
import { generateRoomCode } from "../utils/roomCode.js";
import { USER_PUBLIC_SELECT, toPublicUser } from "../utils/userView.js";

/** Internal select. `passwordHash` is used only to compute `hasPassword` and is never serialized. */
const roomSelect = {
  id: true,
  code: true,
  name: true,
  maxUsers: true,
  ownerId: true,
  createdAt: true,
  messageTtlSeconds: true,
  inviteOnly: true,
  passwordHash: true,
};

/**
 * Capacity model: the room's admin seat is always reserved.
 * Other users may join while (non-admin members) < maxUsers - 1, and the admin can always
 * come back. Total membership therefore never exceeds maxUsers, and the room can never
 * fill up in a way that locks its creator out. Capacity counts unique users (membership
 * rows), not devices or sockets.
 */
const nonAdminSeats = (room) => room.maxUsers - 1;

const onlineCountOf = (roomId) => runtimeManager.get(roomId)?.onlineCount ?? 0;

export async function findRoomByCode(code, db = prisma) {
  const room = await db.room.findUnique({ where: { code }, select: roomSelect });
  if (!room) throw Errors.roomNotFound();
  return room;
}

async function getMembership(roomId, userId, db = prisma) {
  return db.roomMember.findUnique({ where: { roomId_userId: { roomId, userId } } });
}

/** Loads a room and asserts the user currently belongs to it. */
export async function requireMembership(code, userId) {
  const room = await findRoomByCode(code);
  const membership = await getMembership(room.id, userId);
  if (!membership) {
    const ban = await prisma.roomBan.findUnique({ where: { roomId_userId: { roomId: room.id, userId } } });
    throw ban ? Errors.banned() : Errors.notMember();
  }
  return room;
}

/** Admin = the room's creator, and only while they are a current member. Never trusts the client. */
export async function requireAdmin(code, userId) {
  const room = await requireMembership(code, userId);
  if (room.ownerId !== userId) throw Errors.notAdmin();
  return room;
}

export const toRoomSummary = (room, userId, memberCount) => {
  const isAdmin = room.ownerId === userId;
  return {
    id: room.id,
    code: room.code,
    name: room.name,
    maxUsers: room.maxUsers,
    memberCount,
    onlineCount: onlineCountOf(room.id),
    isAdmin,
    messageTtlSeconds: room.messageTtlSeconds ?? null,
    inviteOnly: Boolean(room.inviteOnly),
    ...(isAdmin ? { hasPassword: Boolean(room.passwordHash) } : {}),
    createdAt: room.createdAt,
  };
};

export async function listRoomsForUser(userId) {
  const memberships = await prisma.roomMember.findMany({
    where: { userId },
    orderBy: { joinedAt: "desc" },
    select: {
      joinedAt: true,
      room: { select: { ...roomSelect, _count: { select: { members: true } } } },
    },
  });
  return memberships.map(({ room, joinedAt }) => ({
    ...toRoomSummary(room, userId, room._count.members),
    joinedAt,
  }));
}

export async function createRoom(userId, { name, maxUsers, password, inviteOnly, messageTtlSeconds }) {
  const passwordHash = password ? await hashRoomPassword(password) : null;

  // 900k possible codes; retry on the rare collision.
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = generateRoomCode();
    try {
      const room = await prisma.room.create({
        data: {
          code,
          name,
          maxUsers,
          passwordHash,
          inviteOnly,
          messageTtlSeconds,
          ownerId: userId,
          members: { create: { userId } },
        },
        select: roomSelect,
      });
      return toRoomSummary(room, userId, 1);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") continue;
      throw err;
    }
  }
  throw new Error("Could not allocate a unique Room ID");
}

/**
 * Adds a member inside a transaction, serialized per room with a row lock so concurrent joins
 * can't exceed capacity. Enforces bans and the reserved admin seat.
 * @returns {Promise<{ joined: boolean }>} joined=false means the user was already a member.
 */
export async function addMemberTx(tx, room, userId) {
  await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${room.id}::uuid FOR UPDATE`;

  if (await getMembership(room.id, userId, tx)) return { joined: false };

  const ban = await tx.roomBan.findUnique({ where: { roomId_userId: { roomId: room.id, userId } } });
  if (ban) throw Errors.banned();

  if (room.ownerId !== userId) {
    const others = await tx.roomMember.count({ where: { roomId: room.id, userId: { not: room.ownerId } } });
    if (others >= nonAdminSeats(room)) throw Errors.roomFull();
  }

  await tx.roomMember.create({ data: { roomId: room.id, userId } });
  return { joined: true };
}

/**
 * Joins a room with Room ID + password. Idempotent for existing members.
 * Invite-only rooms don't accept the password; they need an invite.
 */
export async function joinRoom(userId, { code, password }) {
  const room = await findRoomByCode(code);
  if (room.inviteOnly || !room.passwordHash) throw Errors.inviteRequired();

  const passwordOk = await verifyRoomPassword(room.passwordHash, password);
  if (!passwordOk) throw Errors.invalidRoomPassword();

  const result = await prisma.$transaction((tx) => addMemberTx(tx, room, userId));
  const memberCount = await prisma.roomMember.count({ where: { roomId: room.id } });
  return { room: toRoomSummary(room, userId, memberCount), joined: result.joined, ownerId: room.ownerId, raw: room };
}

export async function listMembers(room) {
  const members = await prisma.roomMember.findMany({
    where: { roomId: room.id },
    orderBy: { joinedAt: "asc" },
    select: { joinedAt: true, user: { select: USER_PUBLIC_SELECT } },
  });
  const runtime = runtimeManager.get(room.id);
  return members.map(({ user, joinedAt }) => {
    const status = runtime?.userStatus(user.id) ?? "offline";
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

export async function getRoomDetails(code, userId) {
  const room = await requireMembership(code, userId);
  const members = await listMembers(room);
  return {
    room: {
      ...toRoomSummary(room, userId, members.length),
      adminPresent: members.some((m) => m.isAdmin),
    },
    members,
  };
}

/**
 * Admin-only settings. Room ID and ownership are immutable.
 * @returns {{ room, changes: string[] }}
 */
export async function updateSettings(code, adminId, input) {
  const room = await requireAdmin(code, adminId);
  const data = {};
  const changes = [];

  if (input.name !== undefined && input.name !== room.name) {
    data.name = input.name;
    changes.push("name");
  }
  if (input.maxUsers !== undefined && input.maxUsers !== room.maxUsers) {
    const count = await prisma.roomMember.count({ where: { roomId: room.id } });
    if (input.maxUsers < count) throw Errors.capacityBelowMembers(count);
    data.maxUsers = input.maxUsers;
    changes.push("maxUsers");
  }
  if (input.messageTtlSeconds !== undefined && input.messageTtlSeconds !== room.messageTtlSeconds) {
    data.messageTtlSeconds = input.messageTtlSeconds;
    changes.push("messageTtlSeconds");
  }
  if (input.password !== undefined) {
    data.passwordHash = await hashRoomPassword(input.password);
    changes.push("password");
  }
  if (input.inviteOnly !== undefined && input.inviteOnly !== room.inviteOnly) {
    if (!input.inviteOnly && !room.passwordHash && input.password === undefined) throw Errors.passwordRequired();
    data.inviteOnly = input.inviteOnly;
    changes.push("inviteOnly");
  }

  if (!changes.length) return { room, changes };
  const updated = await prisma.room.update({ where: { id: room.id }, data, select: roomSelect });
  return { room: updated, changes };
}

/** Leaving deletes membership. The admin may leave too; the room and ownership remain. */
export async function leaveRoom(code, userId) {
  const room = await requireMembership(code, userId);
  await prisma.roomMember.delete({ where: { roomId_userId: { roomId: room.id, userId } } });
  return room;
}

async function loadTarget(room, adminId, targetUserId) {
  if (targetUserId === adminId) throw Errors.cannotTargetSelf();
  if (targetUserId === room.ownerId) throw Errors.cannotTargetAdmin();
  const target = await prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true, username: true, displayName: true } });
  if (!target) throw Errors.userNotFound();
  return target;
}

export async function kickMember(code, adminId, targetUserId) {
  const room = await requireAdmin(code, adminId);
  const target = await loadTarget(room, adminId, targetUserId);
  const { count } = await prisma.roomMember.deleteMany({ where: { roomId: room.id, userId: target.id } });
  if (count === 0) throw Errors.userNotFound();
  return { room, target };
}

export async function banMember(code, adminId, targetUserId) {
  const room = await requireAdmin(code, adminId);
  const target = await loadTarget(room, adminId, targetUserId);
  const membership = await getMembership(room.id, target.id);
  if (!membership) throw Errors.userNotFound();

  await prisma.$transaction([
    prisma.roomMember.delete({ where: { roomId_userId: { roomId: room.id, userId: target.id } } }),
    prisma.roomBan.upsert({
      where: { roomId_userId: { roomId: room.id, userId: target.id } },
      create: { roomId: room.id, userId: target.id },
      update: {},
    }),
  ]);
  return { room, target };
}

export async function unbanMember(code, adminId, targetUserId) {
  const room = await requireAdmin(code, adminId);
  const ban = await prisma.roomBan.findUnique({
    where: { roomId_userId: { roomId: room.id, userId: targetUserId } },
    select: { user: { select: { id: true, username: true, displayName: true } } },
  });
  if (!ban) throw Errors.notBanned();
  await prisma.roomBan.delete({ where: { roomId_userId: { roomId: room.id, userId: targetUserId } } });
  return { room, target: ban.user };
}

export async function listBans(code, adminId) {
  const room = await requireAdmin(code, adminId);
  const bans = await prisma.roomBan.findMany({
    where: { roomId: room.id },
    orderBy: { bannedAt: "desc" },
    select: { bannedAt: true, user: { select: USER_PUBLIC_SELECT } },
  });
  return bans.map(({ user, bannedAt }) => ({
    userId: user.id,
    username: user.username,
    displayName: user.displayName ?? null,
    avatar: toPublicUser(user).avatar,
    bannedAt,
  }));
}

/** Permanently deletes the room; memberships, bans and invites cascade. Returns affected user IDs. */
export async function deleteRoom(code, adminId) {
  const room = await requireAdmin(code, adminId);
  const members = await prisma.roomMember.findMany({ where: { roomId: room.id }, select: { userId: true } });
  await prisma.room.delete({ where: { id: room.id } });
  return { room, memberIds: members.map((m) => m.userId) };
}

/** Room ids the user belongs to (for fan-out of profile changes). */
export async function roomIdsForUser(userId) {
  const rows = await prisma.roomMember.findMany({ where: { userId }, select: { roomId: true } });
  return rows.map((r) => r.roomId);
}
