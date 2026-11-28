/*
 * Client-side state for one open room (pure reducer, no React, unit-tested).
 *
 * PRIVACY: messages live only in this in-memory state. Nothing is written to localStorage,
 * sessionStorage, IndexedDB, the Cache API or anywhere else. Leaving the room, reloading the
 * page or closing the tab drops them.
 */

export const REPLY_EXCERPT_LENGTH = 140;

export const initialRoomState = Object.freeze({
  phase: "entering", // entering | ready | error | ended
  room: null,
  members: [],
  onlineIds: [],
  awayIds: [],
  messages: [],
  hasMore: false,
  typing: [],
  ended: null, // { reason: "kicked" | "banned" | "left" | "deleted", roomName }
  error: null, // { code, message }
  unreadFromId: null, // first message received while the user wasn't looking
});

function upsertMessage(messages, message) {
  if (messages.some((m) => m.id === message.id)) return messages;
  if (message.clientId) {
    const idx = messages.findIndex((m) => m.pending && m.clientId === message.clientId);
    if (idx !== -1) {
      const next = messages.slice();
      next[idx] = message;
      return next;
    }
  }
  return [...messages, message];
}

/** Marks replies whose parent disappeared. Never keeps a copy of the parent's text. */
function orphanReplies(messages, goneIds, reason) {
  const gone = new Set(goneIds);
  let changed = false;
  const next = messages.map((m) => {
    if (m.replyTo && gone.has(m.replyTo.id) && !m.replyTo.unavailable) {
      changed = true;
      return { ...m, replyTo: { id: m.replyTo.id, unavailable: true, reason } };
    }
    return m;
  });
  return changed ? next : messages;
}

function removeMessages(state, ids, reason) {
  const gone = new Set(ids);
  const kept = state.messages.filter((m) => !gone.has(m.id));
  if (kept.length === state.messages.length) return state;
  return {
    ...state,
    messages: orphanReplies(kept, ids, reason),
    unreadFromId: gone.has(state.unreadFromId) ? null : state.unreadFromId,
  };
}

const withPresence = (members, onlineIds, awayIds) => {
  const online = new Set(onlineIds);
  const away = new Set(awayIds);
  return members.map((m) => {
    const status = online.has(m.userId) ? (away.has(m.userId) ? "away" : "online") : "offline";
    return m.status === status && m.online === (status !== "offline") ? m : { ...m, status, online: status !== "offline" };
  });
};

export function roomReducer(state, action) {
  switch (action.type) {
    case "ENTERING":
      return state.phase === "ready" ? state : { ...initialRoomState };

    case "SNAPSHOT": {
      const { room, members, messages, typing, hasMore } = action.payload;
      const unsent = state.messages.filter((m) => m.failed);
      return {
        ...state,
        phase: "ready",
        room,
        members,
        onlineIds: members.filter((m) => m.online).map((m) => m.userId),
        awayIds: members.filter((m) => m.status === "away").map((m) => m.userId),
        messages: [...messages, ...unsent],
        hasMore: Boolean(hasMore),
        typing,
        error: null,
        unreadFromId: messages.some((m) => m.id === state.unreadFromId) ? state.unreadFromId : null,
      };
    }

    case "ENTER_FAILED":
      return { ...state, phase: "error", error: action.error };

    case "MESSAGE":
      return { ...state, messages: upsertMessage(state.messages, action.message) };

    case "PENDING":
      return { ...state, messages: [...state.messages, action.message] };

    case "SEND_FAILED":
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.pending && m.clientId === action.clientId ? { ...m, pending: false, failed: true, error: action.error } : m,
        ),
      };

    case "REMOVE_LOCAL":
      return { ...state, messages: state.messages.filter((m) => m.id !== action.id) };

    case "EDITED":
      return {
        ...state,
        messages: state.messages.map((m) => {
          if (m.id === action.id) return { ...m, text: action.text, editedAt: action.editedAt };
          if (m.replyTo?.id === action.id && !m.replyTo.unavailable) {
            return { ...m, replyTo: { ...m.replyTo, excerpt: action.text.slice(0, REPLY_EXCERPT_LENGTH) } };
          }
          return m;
        }),
      };

    case "DELETED":
      return removeMessages(state, [action.id], "deleted");

    case "EXPIRED":
      return removeMessages(state, action.ids, "expired");

    case "REACTIONS":
      return {
        ...state,
        messages: state.messages.map((m) => (m.id === action.messageId ? { ...m, reactions: action.reactions } : m)),
      };

    case "HISTORY": {
      const known = new Set(state.messages.map((m) => m.id));
      const older = action.messages.filter((m) => !known.has(m.id));
      return { ...state, messages: [...older, ...state.messages], hasMore: Boolean(action.hasMore) };
    }

    case "CLEARED":
      return { ...state, messages: state.messages.filter((m) => m.pending), unreadFromId: null };

    case "PRESENCE": {
      const awayIds = action.awayUserIds ?? [];
      return {
        ...state,
        onlineIds: action.onlineUserIds,
        awayIds,
        room: state.room && { ...state.room, onlineCount: action.onlineCount },
        members: withPresence(state.members, action.onlineUserIds, awayIds),
      };
    }

    case "MEMBERS":
      return {
        ...state,
        members: withPresence(action.members, action.members.filter((m) => m.online).map((m) => m.userId), state.awayIds),
        onlineIds: action.members.filter((m) => m.online).map((m) => m.userId),
        room: state.room && {
          ...state.room,
          memberCount: action.members.length,
          adminPresent: action.members.some((m) => m.isAdmin),
        },
      };

    case "MEMBER_UPDATED":
      return {
        ...state,
        members: state.members.map((m) =>
          m.userId === action.member.userId ? { ...m, displayName: action.member.displayName, avatar: action.member.avatar } : m,
        ),
      };

    case "SETTINGS":
      return { ...state, room: state.room && { ...state.room, ...action.room } };

    case "TYPING":
      return { ...state, typing: action.typing };

    case "MARK_UNREAD":
      return state.unreadFromId ? state : { ...state, unreadFromId: action.id };

    case "CLEAR_UNREAD":
      return state.unreadFromId ? { ...state, unreadFromId: null } : state;

    case "ENDED":
      return { ...state, phase: "ended", ended: action.ended, typing: [], messages: [], unreadFromId: null };

    default:
      return state;
  }
}

/** Display name for a user id, preferring the live member list over what a message carried. */
export function nameFor(membersById, userId, fallback) {
  const m = membersById.get(userId);
  return m?.displayName || m?.username || fallback?.displayName || fallback?.username || "Someone";
}
