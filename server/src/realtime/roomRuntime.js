import { randomUUID } from "node:crypto";
import { listMembers, roomIdsForUser } from "../services/room.service.js";
import { S2C, roomChannel, userChannel } from "./events.js";
import { getIo } from "./hub.js";
import { runtimeManager } from "./runtime/RoomRuntimeManager.js";

/**
 * Realtime facade: ties the RoomRuntimeManager (ephemeral state) to Socket.IO broadcasts.
 * REST controllers call these after their database change has succeeded.
 *
 * Invariant: a room with zero online users keeps its messages only for the empty-room grace
 * period (EMPTY_ROOM_GRACE_MS, default 15 s); then RoomRuntimeManager.dispose() destroys them.
 */

export function wireRuntimeBroadcasts(io) {
  runtimeManager.configure({
    broadcast: (roomId, event, payload) => io.to(roomChannel(roomId)).emit(event, payload),
  });
}

// Suppresses a redundant "came online" notice right after someone joins/creates a room.
const RECENT_JOIN_MS = 60_000;
const recentJoins = new Map(); // `${roomId}:${userId}` -> timestamp

export function markRecentJoin(roomId, userId) {
  recentJoins.set(`${roomId}:${userId}`, Date.now());
}

function consumeRecentJoin(roomId, userId) {
  const key = `${roomId}:${userId}`;
  const at = recentJoins.get(key);
  recentJoins.delete(key);
  return at !== undefined && Date.now() - at < RECENT_JOIN_MS;
}

setInterval(() => {
  const cutoff = Date.now() - RECENT_JOIN_MS;
  for (const [key, at] of recentJoins) if (at < cutoff) recentJoins.delete(key);
}, RECENT_JOIN_MS).unref();

const nameOf = (user) => user.displayName || user.username;
const live = (roomId) => {
  const runtime = runtimeManager.get(roomId);
  return runtime && !runtime.disposed && runtime.onlineCount > 0 ? runtime : null;
};

// ---------- messages ----------

export function buildUserMessage(user, text, extra = {}) {
  return {
    id: randomUUID(),
    type: "user",
    userId: user.id,
    username: user.username,
    displayName: user.displayName ?? null,
    text,
    ...extra,
  };
}

/**
 * Stores a message in the room's runtime and broadcasts it. With nobody online there is no one
 * to deliver to and nothing is retained. @returns the serialized message, or null
 */
export function publishMessage(roomId, message) {
  const runtime = live(roomId);
  if (!runtime) return null;
  const { message: stored, trimmedIds } = runtime.addMessage(message);
  if (trimmedIds.length) getIo().to(roomChannel(roomId)).emit(S2C.MESSAGE_EXPIRED, { roomId, ids: trimmedIds, reason: "memory" });
  const serialized = runtime.serialize(stored);
  getIo().to(roomChannel(roomId)).emit(S2C.MESSAGE_NEW, { roomId, message: serialized });
  return serialized;
}

/**
 * System notices. `transient` ones (came online / went offline) are delivered but never stored,
 * so presence chatter doesn't crowd the conversation or use memory.
 */
export function publishSystem(roomId, event, text, extra = {}, { transient = false } = {}) {
  const message = { id: randomUUID(), type: "system", event, text, ...extra };
  if (!transient) return publishMessage(roomId, message);
  const runtime = live(roomId);
  if (!runtime) return null;
  const now = runtimeManager.scheduler.now();
  const serialized = runtime.serialize({ ...message, createdAt: now, expiresAt: null });
  getIo().to(roomChannel(roomId)).emit(S2C.MESSAGE_NEW, { roomId, message: serialized });
  return serialized;
}

// ---------- presence & members ----------

export function broadcastPresence(roomId) {
  const runtime = runtimeManager.get(roomId);
  if (!runtime || runtime.disposed) return;
  getIo().to(roomChannel(roomId)).emit(S2C.PRESENCE_UPDATE, runtime.presencePayload());
}

export function broadcastTyping(roomId) {
  const runtime = runtimeManager.get(roomId);
  if (!runtime || runtime.disposed) return;
  getIo().to(roomChannel(roomId)).emit(S2C.TYPING_UPDATE, { roomId, typing: runtime.typingList() });
}

export async function broadcastMembers(room) {
  if (!live(room.id)) return;
  const members = await listMembers(room);
  getIo().to(roomChannel(room.id)).emit(S2C.MEMBERS_UPDATE, { roomId: room.id, members });
}

export function notifyRoomsChanged(userIds) {
  const ids = [].concat(userIds);
  if (ids.length) getIo().to(ids.map(userChannel)).emit(S2C.ROOMS_CHANGED);
}

/** Registers a socket as viewing a room. */
export function attachSocket(socket, room) {
  const runtime = runtimeManager.ensure(room); // may throw SERVER_BUSY (memory guard)
  socket.join(roomChannel(room.id));
  socket.data.rooms.set(room.code, room.id);
  return runtime.attach(socket.id, socket.data.user);
}

/** A single connection stops viewing a room (navigated away, closed tab, lost network). */
export function detachSocket(socket, code) {
  const roomId = socket.data.rooms.get(code);
  if (!roomId) return;
  const user = socket.data.user;
  socket.leave(roomChannel(roomId));
  socket.data.rooms.delete(code);

  const runtime = runtimeManager.get(roomId);
  if (!runtime) return;
  const { userWentOffline } = runtime.detach(socket.id, user.id);
  if (!userWentOffline || !live(roomId)) return; // last person left: grace period, then destroyed
  broadcastTyping(roomId);
  publishSystem(roomId, "offline", `${nameOf(user)} went offline`, { userId: user.id }, { transient: true });
  broadcastPresence(roomId);
}

/** Called after a socket enters a room. */
export function announceEntered(roomId, user, userCameOnline) {
  if (!userCameOnline) return;
  if (!consumeRecentJoin(roomId, user.id)) {
    publishSystem(roomId, "online", `${nameOf(user)} came online`, { userId: user.id }, { transient: true });
  }
  broadcastPresence(roomId);
}

/** Forcibly disconnects every device of a user from a room's realtime channel (no notices). */
function detachUserSilently(room, userId) {
  const runtime = runtimeManager.get(room.id);
  if (!runtime) return;
  const io = getIo();
  for (const socketId of runtime.removeUser(userId)) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) continue;
    socket.leave(roomChannel(room.id));
    socket.data.rooms.delete(room.code);
  }
  broadcastTyping(room.id);
}

// ---------- membership lifecycle (called by REST controllers after DB changes succeed) ----------

export async function onMemberJoined(room, user) {
  markRecentJoin(room.id, user.id);
  const runtime = live(room.id);
  publishSystem(room.id, "join", `${nameOf(user)} joined the room`, { userId: user.id });
  await broadcastMembers(room);
  notifyRoomsChanged([user.id, ...(runtime?.onlineUserIds() ?? [])]);
}

async function onMemberRemoved(room, user, { reason, event, text }) {
  detachUserSilently(room, user.id);
  getIo().to(userChannel(user.id)).emit(S2C.ROOM_REMOVED, { code: room.code, roomId: room.id, reason });
  notifyRoomsChanged([user.id, ...(runtimeManager.get(room.id)?.onlineUserIds() ?? [])]);
  if (!live(room.id)) return;
  publishSystem(room.id, event, text, { userId: user.id });
  broadcastPresence(room.id);
  await broadcastMembers(room);
}

export const onMemberLeft = (room, user) =>
  onMemberRemoved(room, user, { reason: "left", event: "leave", text: `${nameOf(user)} left the room` });

export const onMemberKicked = (room, user) =>
  onMemberRemoved(room, user, { reason: "kicked", event: "kick", text: `${nameOf(user)} was kicked by the admin` });

export async function onMemberBanned(room, user) {
  await onMemberRemoved(room, user, { reason: "banned", event: "ban", text: `${nameOf(user)} was banned by the admin` });
  getIo().to(userChannel(room.ownerId)).emit(S2C.BANS_CHANGED, { roomId: room.id, code: room.code });
}

export function onMemberUnbanned(room, user) {
  publishSystem(room.id, "unban", `${nameOf(user)} was unbanned`, { userId: user.id });
  getIo().to(userChannel(room.ownerId)).emit(S2C.BANS_CHANGED, { roomId: room.id, code: room.code });
}

export function onRoomDeleted(room, memberIds) {
  const io = getIo();
  // Everyone viewing the room, plus every former member's other devices / Home screen.
  io.to([roomChannel(room.id), ...memberIds.map(userChannel)]).emit(S2C.ROOM_DELETED, {
    roomId: room.id,
    code: room.code,
    name: room.name,
  });
  const runtime = runtimeManager.get(room.id);
  for (const socketId of runtime?.socketIds() ?? []) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) continue;
    socket.leave(roomChannel(room.id));
    socket.data.rooms.delete(room.code);
  }
  runtimeManager.dispose(room.id); // no grace: the room is gone
  notifyRoomsChanged(memberIds);
}

export function clearChat(roomId, adminUser) {
  runtimeManager.get(roomId)?.clearMessages();
  getIo().to(roomChannel(roomId)).emit(S2C.CHAT_CLEARED, { roomId });
  publishSystem(roomId, "clear", `${nameOf(adminUser)} cleared the chat`, { userId: adminUser.id });
}

export const formatTtl = (seconds) => {
  if (!seconds) return "until everyone leaves";
  if (seconds % 86_400 === 0) return `${seconds / 86_400} day${seconds === 86_400 ? "" : "s"}`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`;
  if (seconds % 60 === 0) return `${seconds / 60} minute${seconds === 60 ? "" : "s"}`;
  return `${seconds} seconds`;
};

export const publicRoomSettings = (room) => ({
  name: room.name,
  maxUsers: room.maxUsers,
  messageTtlSeconds: room.messageTtlSeconds ?? null,
  inviteOnly: Boolean(room.inviteOnly),
});

/** Room settings changed by the admin: update the live runtime (lifetimes are server-enforced) and tell everyone. */
export function onRoomSettingsChanged(room, changes, admin) {
  const runtime = runtimeManager.get(room.id);
  if (runtime && !runtime.disposed) {
    runtime.applySettings({
      name: room.name,
      ...(changes.includes("messageTtlSeconds") ? { messageTtlSeconds: room.messageTtlSeconds } : {}),
    });
  }
  getIo().to(roomChannel(room.id)).emit(S2C.ROOM_SETTINGS, { roomId: room.id, room: publicRoomSettings(room) });
  const who = nameOf(admin);
  if (changes.includes("messageTtlSeconds")) {
    publishSystem(room.id, "settings", `${who} set messages to disappear ${room.messageTtlSeconds ? `after ${formatTtl(room.messageTtlSeconds)}` : "when everyone leaves"}`);
  }
  if (changes.includes("name")) publishSystem(room.id, "settings", `${who} renamed the room to "${room.name}"`);
  if (changes.includes("inviteOnly")) {
    publishSystem(room.id, "settings", room.inviteOnly ? `${who} made the room invite-only` : `${who} allowed joining with the room password`);
  }
  if (changes.includes("maxUsers")) publishSystem(room.id, "settings", `${who} changed the room capacity to ${room.maxUsers}`);
  notifyRoomsChanged(runtime?.onlineUserIds() ?? []);
}

export function onInvitesChanged(room) {
  getIo().to(userChannel(room.ownerId)).emit(S2C.INVITES_CHANGED, { roomId: room.id, code: room.code });
}

/** Display name / avatar changed: refresh connected sockets and every active room the user belongs to. */
export async function onProfileChanged(user) {
  const io = getIo();
  const socketIds = io.sockets.adapter.rooms.get(userChannel(user.id)) ?? new Set();
  for (const id of socketIds) {
    const socket = io.sockets.sockets.get(id);
    if (socket?.data.user) socket.data.user = { ...socket.data.user, displayName: user.displayName ?? null };
  }
  const member = { userId: user.id, displayName: user.displayName ?? null, avatar: user.avatar };
  for (const roomId of await roomIdsForUser(user.id)) {
    const runtime = runtimeManager.get(roomId);
    if (!runtime || runtime.disposed) continue;
    runtime.updateUser(user);
    io.to(roomChannel(roomId)).emit(S2C.MEMBER_UPDATED, { roomId, member });
  }
}
