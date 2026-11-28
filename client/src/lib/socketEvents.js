/** Mirror of server/src/realtime/events.js */
export const C2S = Object.freeze({
  ROOM_ENTER: "room:enter",
  ROOM_EXIT: "room:exit",
  MESSAGE_SEND: "message:send",
  MESSAGE_EDIT: "message:edit",
  MESSAGE_DELETE: "message:delete",
  REACTION_TOGGLE: "reaction:toggle",
  MESSAGE_SEARCH: "message:search",
  MESSAGE_HISTORY: "message:history",
  TYPING_SET: "typing:set",
  PRESENCE_SET: "presence:set",
  CHAT_CLEAR: "chat:clear",
});

export const S2C = Object.freeze({
  MESSAGE_NEW: "message:new",
  MESSAGE_EDITED: "message:edited",
  MESSAGE_DELETED: "message:deleted",
  MESSAGE_EXPIRED: "message:expired",
  REACTION_UPDATE: "reaction:update",
  CHAT_CLEARED: "chat:cleared",
  TYPING_UPDATE: "typing:update",
  PRESENCE_UPDATE: "room:presence",
  MEMBERS_UPDATE: "room:members",
  MEMBER_UPDATED: "room:member-updated",
  ROOM_SETTINGS: "room:settings",
  ROOM_REMOVED: "room:removed",
  ROOM_DELETED: "room:deleted",
  BANS_CHANGED: "room:bans-changed",
  INVITES_CHANGED: "room:invites-changed",
  ROOMS_CHANGED: "rooms:changed",
  SESSION_EXPIRED: "session:expired",
  SESSION_REVOKED: "session:revoked",
});

/** Emits with an acknowledgement and a timeout; resolves to the server's { ok, ... } reply. */
export function emitWithAck(socket, event, payload, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!socket) {
      resolve({ ok: false, error: { code: "NETWORK", message: "You're offline. Try again when you reconnect." } });
      return;
    }
    socket.timeout(timeoutMs).emit(event, payload, (err, reply) => {
      if (err) resolve({ ok: false, error: { code: "TIMEOUT", message: "The server didn't respond. Try again." } });
      else resolve(reply ?? { ok: false, error: { code: "UNKNOWN", message: "Unexpected response" } });
    });
  });
}
