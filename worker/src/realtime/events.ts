/**
 * Socket.IO event contract. Mirrored in client/src/lib/socketEvents.js.
 *
 * Client → server events are always emitted with an acknowledgement and answered with
 * { ok: true, ...result } or { ok: false, error: { code, message } }.
 * Every room-scoped event is authorized on the server (membership / authorship / admin).
 */
export const C2S = Object.freeze({
  ROOM_ENTER: "room:enter", // { code } -> snapshot
  ROOM_EXIT: "room:exit", // { code }
  MESSAGE_SEND: "message:send", // { code, text, clientId?, replyToId? } -> { message }
  MESSAGE_EDIT: "message:edit", // { code, messageId, text } -> { message }  (own messages)
  MESSAGE_DELETE: "message:delete", // { code, messageId }  (own messages; admin may delete any)
  REACTION_TOGGLE: "reaction:toggle", // { code, messageId, emoji }
  MESSAGE_SEARCH: "message:search", // { code, query } -> { results }  (runtime memory only)
  MESSAGE_HISTORY: "message:history", // { code, beforeId, limit? } -> { messages, hasMore }
  TYPING_SET: "typing:set", // { code, isTyping }
  PRESENCE_SET: "presence:set", // { away }  (applies to every room this connection has open)
  CHAT_CLEAR: "chat:clear", // { code }  (admin)
});

export const S2C = Object.freeze({
  MESSAGE_NEW: "message:new", // { roomId, message }
  MESSAGE_EDITED: "message:edited", // { roomId, id, text, editedAt }
  MESSAGE_DELETED: "message:deleted", // { roomId, id }
  MESSAGE_EXPIRED: "message:expired", // { roomId, ids, reason: "expired" | "memory" }
  REACTION_UPDATE: "reaction:update", // { roomId, messageId, reactions }
  CHAT_CLEARED: "chat:cleared", // { roomId }
  TYPING_UPDATE: "typing:update", // { roomId, typing }
  PRESENCE_UPDATE: "room:presence", // { roomId, onlineUserIds, awayUserIds, onlineCount }
  MEMBERS_UPDATE: "room:members", // { roomId, members }
  MEMBER_UPDATED: "room:member-updated", // { roomId, member: { userId, displayName, avatar } }
  ROOM_SETTINGS: "room:settings", // { roomId, room }
  ROOM_REMOVED: "room:removed", // you lost access: { code, reason: "left" | "kicked" | "banned" }
  ROOM_DELETED: "room:deleted",
  BANS_CHANGED: "room:bans-changed", // admin only
  INVITES_CHANGED: "room:invites-changed", // admin only
  ROOMS_CHANGED: "rooms:changed", // your Home list should refresh
  SESSION_EXPIRED: "session:expired",
  SESSION_REVOKED: "session:revoked", // { reason } — this device was signed out
});

export const roomChannel = (roomId: string) => `room:${roomId}`;
export const userChannel = (userId: string) => `user:${userId}`;
