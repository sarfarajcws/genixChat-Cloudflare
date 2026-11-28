import { prisma } from "../lib/prisma.js";
import { Errors } from "../utils/errors.js";
import { securityEvent } from "../utils/securityLog.js";
import { generateInviteToken, hashToken } from "../utils/tokens.js";
import { addMemberTx, findRoomByCode, requireAdmin, toRoomSummary } from "./room.service.js";

const inviteSelect = {
  id: true,
  roomId: true,
  maxUses: true,
  useCount: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
};

export function inviteStatus(invite, now = Date.now()) {
  if (invite.revokedAt) return "revoked";
  if (invite.expiresAt && invite.expiresAt.getTime() <= now) return "expired";
  if (invite.maxUses !== null && invite.useCount >= invite.maxUses) return "used_up";
  return "active";
}

const statusError = {
  revoked: Errors.inviteRevoked,
  expired: Errors.inviteExpired,
  used_up: Errors.inviteUsedUp,
};

/** Admin view. Never contains the raw token (it isn't stored). */
const toInviteView = (invite) => ({
  id: invite.id,
  maxUses: invite.maxUses,
  useCount: invite.useCount,
  expiresAt: invite.expiresAt,
  revokedAt: invite.revokedAt,
  createdAt: invite.createdAt,
  status: inviteStatus(invite),
});

/** Creates an invite. The raw token is returned exactly once. */
export async function createInvite(code, adminId, { maxUses, expiresInSeconds }) {
  const room = await requireAdmin(code, adminId);
  const token = generateInviteToken();
  const invite = await prisma.roomInvite.create({
    data: {
      roomId: room.id,
      tokenHash: hashToken(token),
      createdById: adminId,
      maxUses,
      expiresAt: expiresInSeconds ? new Date(Date.now() + expiresInSeconds * 1000) : null,
    },
    select: inviteSelect,
  });
  securityEvent("invite_created", { userId: adminId, roomId: room.id, inviteId: invite.id });
  return { room, invite: toInviteView(invite), token };
}

export async function listInvites(code, adminId) {
  const room = await requireAdmin(code, adminId);
  const invites = await prisma.roomInvite.findMany({
    where: { roomId: room.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: inviteSelect,
  });
  return invites.map(toInviteView);
}

export async function revokeInvite(code, adminId, inviteId) {
  const room = await requireAdmin(code, adminId);
  const { count } = await prisma.roomInvite.updateMany({
    where: { id: inviteId, roomId: room.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) throw Errors.inviteInvalid();
  securityEvent("invite_revoked", { userId: adminId, roomId: room.id, inviteId });
  return room;
}

async function findInviteByToken(token, db = prisma) {
  return db.roomInvite.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { ...inviteSelect, room: { select: { id: true, code: true, name: true, maxUsers: true, inviteOnly: true, messageTtlSeconds: true, ownerId: true } } },
  });
}

/** What an invitee may see before accepting. Doesn't reveal the Room ID to non-members. */
export async function previewInvite(userId, token) {
  const invite = await findInviteByToken(token);
  if (!invite) throw Errors.inviteInvalid();
  const status = inviteStatus(invite);
  if (status !== "active") throw statusError[status]();

  const [memberCount, membership, ban] = await Promise.all([
    prisma.roomMember.count({ where: { roomId: invite.roomId } }),
    prisma.roomMember.findUnique({ where: { roomId_userId: { roomId: invite.roomId, userId } } }),
    prisma.roomBan.findUnique({ where: { roomId_userId: { roomId: invite.roomId, userId } } }),
  ]);
  return {
    room: {
      name: invite.room.name,
      memberCount,
      maxUsers: invite.room.maxUsers,
      inviteOnly: invite.room.inviteOnly,
      messageTtlSeconds: invite.room.messageTtlSeconds,
      ...(membership ? { code: invite.room.code } : {}),
    },
    alreadyMember: Boolean(membership),
    banned: Boolean(ban),
    invite: {
      expiresAt: invite.expiresAt,
      usesLeft: invite.maxUses === null ? null : invite.maxUses - invite.useCount,
    },
  };
}

/**
 * Redeems an invite atomically: the invite row is locked, then the room row (inside addMemberTx),
 * so usage limits and capacity hold under concurrency. Existing members don't consume a use.
 */
export async function acceptInvite(userId, token) {
  const tokenHash = hashToken(token);
  const outcome = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM room_invites WHERE token_hash = ${tokenHash} FOR UPDATE`;
    const invite = await findInviteByToken(token, tx);
    if (!invite) throw Errors.inviteInvalid();
    const status = inviteStatus(invite);
    if (status !== "active") throw statusError[status]();

    const { joined } = await addMemberTx(tx, invite.room, userId);
    if (joined) await tx.roomInvite.update({ where: { id: invite.id }, data: { useCount: { increment: 1 } } });
    return { joined, code: invite.room.code, inviteId: invite.id };
  });

  const room = await findRoomByCode(outcome.code);
  const memberCount = await prisma.roomMember.count({ where: { roomId: room.id } });
  if (outcome.joined) securityEvent("invite_redeemed", { userId, roomId: room.id, inviteId: outcome.inviteId });
  return { room: toRoomSummary(room, userId, memberCount), joined: outcome.joined, raw: room };
}
