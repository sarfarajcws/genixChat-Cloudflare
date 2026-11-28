import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Deps, RoomLite } from "../deps";
import { roomBans, roomInvites, roomMembers, rooms } from "../db/schema";
import { Errors } from "../errors";
import { generateInviteToken, hashToken } from "../lib/tokens";
import { securityEvent } from "../securityLog";
import { ROOM_COLUMNS, countMembers, explainRefusedJoin, findRoomByCode, requireAdmin, toRoomSummary, type RoomRow } from "./room.service";

const INVITE_COLUMNS = {
  id: roomInvites.id,
  roomId: roomInvites.roomId,
  maxUses: roomInvites.maxUses,
  useCount: roomInvites.useCount,
  expiresAt: roomInvites.expiresAt,
  revokedAt: roomInvites.revokedAt,
  createdAt: roomInvites.createdAt,
};

interface InviteRow {
  id: string;
  roomId: string;
  maxUses: number | null;
  useCount: number;
  expiresAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
}

export type InviteStatus = "active" | "revoked" | "expired" | "used_up";

export function inviteStatus(invite: Pick<InviteRow, "revokedAt" | "expiresAt" | "maxUses" | "useCount">, now = Date.now()): InviteStatus {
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
const toInviteView = (invite: InviteRow) => ({
  id: invite.id,
  maxUses: invite.maxUses,
  useCount: invite.useCount,
  expiresAt: invite.expiresAt,
  revokedAt: invite.revokedAt,
  createdAt: invite.createdAt,
  status: inviteStatus(invite),
});

/** Creates an invite. The raw token is returned exactly once. */
export async function createInvite(
  deps: Deps,
  code: string,
  adminId: string,
  { maxUses, expiresInSeconds }: { maxUses: number | null; expiresInSeconds: number | null },
) {
  const room = await requireAdmin(deps, code, adminId);
  const token = generateInviteToken();
  const [invite] = await deps.db
    .insert(roomInvites)
    .values({
      roomId: room.id,
      tokenHash: await hashToken(token),
      createdById: adminId,
      maxUses,
      expiresAt: expiresInSeconds ? new Date(Date.now() + expiresInSeconds * 1000) : null,
    })
    .returning(INVITE_COLUMNS);
  securityEvent("invite_created", { userId: adminId, roomId: room.id, inviteId: invite.id });
  return { room, invite: toInviteView(invite), token };
}

export async function listInvites(deps: Deps, code: string, adminId: string) {
  const room = await requireAdmin(deps, code, adminId);
  const invites = await deps.db
    .select(INVITE_COLUMNS)
    .from(roomInvites)
    .where(eq(roomInvites.roomId, room.id))
    .orderBy(desc(roomInvites.createdAt))
    .limit(100);
  return invites.map(toInviteView);
}

export async function revokeInvite(deps: Deps, code: string, adminId: string, inviteId: string) {
  const room = await requireAdmin(deps, code, adminId);
  const revoked = await deps.db
    .update(roomInvites)
    .set({ revokedAt: new Date() })
    .where(and(eq(roomInvites.id, inviteId), eq(roomInvites.roomId, room.id), isNull(roomInvites.revokedAt)))
    .returning({ id: roomInvites.id });
  if (revoked.length === 0) throw Errors.inviteInvalid();
  securityEvent("invite_revoked", { userId: adminId, roomId: room.id, inviteId });
  return room;
}

async function findInviteByTokenHash(deps: Deps, tokenHash: string) {
  const [row] = await deps.db
    .select({ ...INVITE_COLUMNS, room: ROOM_COLUMNS })
    .from(roomInvites)
    .innerJoin(rooms, eq(rooms.id, roomInvites.roomId))
    .where(eq(roomInvites.tokenHash, tokenHash))
    .limit(1);
  return row;
}

/** What an invitee may see before accepting. Doesn't reveal the Room ID to non-members. */
export async function previewInvite(deps: Deps, userId: string, token: string) {
  const invite = await findInviteByTokenHash(deps, await hashToken(token));
  if (!invite) throw Errors.inviteInvalid();
  const status = inviteStatus(invite);
  if (status !== "active") throw statusError[status]();

  const [memberCount, membership, ban] = await Promise.all([
    countMembers(deps, invite.roomId),
    deps.db
      .select({ userId: roomMembers.userId })
      .from(roomMembers)
      .where(and(eq(roomMembers.roomId, invite.roomId), eq(roomMembers.userId, userId)))
      .limit(1),
    deps.db
      .select({ userId: roomBans.userId })
      .from(roomBans)
      .where(and(eq(roomBans.roomId, invite.roomId), eq(roomBans.userId, userId)))
      .limit(1),
  ]);
  return {
    room: {
      name: invite.room.name,
      memberCount,
      maxUsers: invite.room.maxUsers,
      inviteOnly: invite.room.inviteOnly,
      messageTtlSeconds: invite.room.messageTtlSeconds,
      ...(membership.length ? { code: invite.room.code } : {}),
    },
    alreadyMember: membership.length > 0,
    banned: ban.length > 0,
    invite: {
      expiresAt: invite.expiresAt,
      usesLeft: invite.maxUses === null ? null : invite.maxUses - invite.useCount,
    },
  };
}

/**
 * Redeems an invite atomically. One batch (= one transaction) locks the invite row, then the room
 * row, then runs a single statement that re-checks the invite, ban and capacity against fresh data,
 * inserts the membership and only then consumes a use. Usage limits and capacity therefore hold
 * under concurrency, and existing members never consume a use.
 */
export async function acceptInvite(deps: Deps, userId: string, token: string) {
  const tokenHash = await hashToken(token);
  const invite = await findInviteByTokenHash(deps, tokenHash);
  if (!invite) throw Errors.inviteInvalid();
  const status = inviteStatus(invite);
  if (status !== "active") throw statusError[status]();

  const roomId = invite.roomId;
  const now = new Date().toISOString();
  const [, , consumed] = await deps.db.batch([
    deps.db.execute(sql`SELECT id FROM room_invites WHERE token_hash = ${tokenHash} FOR UPDATE`),
    deps.db.execute(sql`SELECT id FROM rooms WHERE id = ${roomId}::uuid FOR UPDATE`),
    deps.db.execute(sql`
      WITH ins AS (
        INSERT INTO room_members (room_id, user_id, joined_at)
        SELECT r.id, ${userId}::uuid, ${now}::timestamp FROM rooms r
        WHERE r.id = ${roomId}::uuid
          AND NOT EXISTS (SELECT 1 FROM room_members m WHERE m.room_id = r.id AND m.user_id = ${userId}::uuid)
          AND NOT EXISTS (SELECT 1 FROM room_bans b WHERE b.room_id = r.id AND b.user_id = ${userId}::uuid)
          AND (
            r.owner_id = ${userId}::uuid
            OR (SELECT count(*) FROM room_members m WHERE m.room_id = r.id AND m.user_id <> r.owner_id) < r.max_users - 1
          )
          AND EXISTS (
            SELECT 1 FROM room_invites i
            WHERE i.token_hash = ${tokenHash} AND i.revoked_at IS NULL
              AND (i.expires_at IS NULL OR i.expires_at > ${now}::timestamp)
              AND (i.max_uses IS NULL OR i.use_count < i.max_uses)
          )
        RETURNING 1
      )
      UPDATE room_invites SET use_count = use_count + 1
      WHERE token_hash = ${tokenHash} AND EXISTS (SELECT 1 FROM ins)
      RETURNING 1`),
  ]);

  let joined = (consumed.rowCount ?? consumed.rows.length) > 0;
  if (!joined) {
    // Refused: it may have been revoked / used up / expired meanwhile, or the user is banned or the room is full.
    const fresh = await findInviteByTokenHash(deps, tokenHash);
    if (!fresh) throw Errors.inviteInvalid();
    const freshStatus = inviteStatus(fresh);
    const alreadyMember = (await explainRefusedJoinSafe(deps, roomId, userId)) === "member";
    if (!alreadyMember) {
      if (freshStatus !== "active") throw statusError[freshStatus]();
      await explainRefusedJoin(deps, roomId, userId); // throws banned / full
    }
    joined = false;
  }

  const room = await findRoomByCode(deps, invite.room.code);
  const memberCount = await countMembers(deps, room.id);
  if (joined) securityEvent("invite_redeemed", { userId, roomId: room.id, inviteId: invite.id });
  return { room, summary: toRoomSummary(room, userId, memberCount, 0), joined, inviteId: invite.id };
}

async function explainRefusedJoinSafe(deps: Deps, roomId: string, userId: string): Promise<"member" | "other"> {
  const [member] = await deps.db
    .select({ userId: roomMembers.userId })
    .from(roomMembers)
    .where(and(eq(roomMembers.roomId, roomId), eq(roomMembers.userId, userId)))
    .limit(1);
  return member ? "member" : "other";
}

export type { RoomRow, RoomLite };
