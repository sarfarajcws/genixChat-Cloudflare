import { prisma } from "../../lib/prisma.js";
import { listMembers, requireMembership } from "../../services/room.service.js";
import { Errors } from "../../utils/errors.js";
import { socketPresenceSchema, socketRoomRefSchema } from "../../validation/schemas.js";
import { C2S } from "../events.js";
import { announceEntered, attachSocket, broadcastPresence, detachSocket } from "../roomRuntime.js";
import { runtimeManager } from "../runtime/RoomRuntimeManager.js";
import { enforceLimit, parsePayload, safeHandler } from "./shared.js";

async function snapshot(socket, room) {
  const userId = socket.data.user.id;
  const runtime = runtimeManager.get(room.id);
  const members = await listMembers(room);
  const messages = runtime?.snapshotMessages() ?? [];
  return {
    room: {
      id: room.id,
      code: room.code,
      name: room.name,
      maxUsers: room.maxUsers,
      isAdmin: room.ownerId === userId,
      adminPresent: members.some((m) => m.isAdmin),
      onlineCount: runtime?.onlineCount ?? 0,
      messageTtlSeconds: room.messageTtlSeconds ?? null,
      inviteOnly: Boolean(room.inviteOnly),
      ...(room.ownerId === userId ? { hasPassword: Boolean(room.passwordHash) } : {}),
    },
    members,
    messages,
    hasMore: messages.length > 0 && Boolean(runtime?.hasOlderThan(messages[0].id)),
    typing: (runtime?.typingList() ?? []).filter((t) => t.userId !== userId),
  };
}

export function registerRoomHandlers(socket) {
  const user = socket.data.user;

  socket.on(
    C2S.ROOM_ENTER,
    safeHandler(socket, C2S.ROOM_ENTER, async (payload) => {
      const { code } = parsePayload(socketRoomRefSchema, payload);
      enforceLimit(user.id, "enter");
      const room = await requireMembership(code, user.id); // throws ROOM_NOT_FOUND / NOT_MEMBER / BANNED

      if (socket.data.rooms.has(code) && runtimeManager.get(room.id)?.isOnline(user.id)) {
        return snapshot(socket, room); // reconnect / duplicate enter
      }
      socket.data.rooms.delete(code);

      const { userCameOnline } = attachSocket(socket, room);
      if (socket.data.away) runtimeManager.get(room.id)?.setAway(socket.id, user.id, true);

      // Close the race with a concurrent kick/ban/leave that removed the membership
      // between the check above and joining the channel.
      const stillMember = await prisma.roomMember.findUnique({
        where: { roomId_userId: { roomId: room.id, userId: user.id } },
        select: { userId: true },
      });
      if (!stillMember) {
        detachSocket(socket, code);
        throw Errors.notMember();
      }

      announceEntered(room.id, socket.data.user, userCameOnline);
      return snapshot(socket, room);
    }),
  );

  socket.on(
    C2S.ROOM_EXIT,
    safeHandler(socket, C2S.ROOM_EXIT, async (payload) => {
      const { code } = parsePayload(socketRoomRefSchema, payload);
      detachSocket(socket, code);
      return {};
    }),
  );

  // Away / active for this connection, across every room it has open.
  socket.on(
    C2S.PRESENCE_SET,
    safeHandler(socket, C2S.PRESENCE_SET, async (payload) => {
      const { away } = parsePayload(socketPresenceSchema, payload);
      enforceLimit(user.id, "presence");
      socket.data.away = away;
      for (const roomId of socket.data.rooms.values()) {
        if (runtimeManager.get(roomId)?.setAway(socket.id, user.id, away)) broadcastPresence(roomId);
      }
      return {};
    }),
  );

  socket.on("disconnect", () => {
    for (const code of [...socket.data.rooms.keys()]) detachSocket(socket, code);
  });
}
