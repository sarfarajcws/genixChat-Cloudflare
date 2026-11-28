import { useCallback, useEffect, useReducer, useRef } from "react";
import { useAuth } from "../context/AuthContext.jsx";
import { useSocket } from "../context/SocketContext.jsx";
import { C2S, S2C, emitWithAck } from "../lib/socketEvents.js";
import { initialRoomState, roomReducer } from "../state/roomReducer.js";
import { useSocketEvent } from "./useSocketEvent.js";

/*
 * Realtime session for one open room. Messages live only in this hook's memory (the reducer):
 * nothing is written to localStorage, sessionStorage, IndexedDB or caches.
 */
export function useRoomSession(code) {
  const { user } = useAuth();
  const { socket, status } = useSocket();
  const [state, dispatch] = useReducer(roomReducer, initialRoomState);
  const roomIdRef = useRef(null);
  const enteredRef = useRef(false);
  const suppressRemovalRef = useRef(false);
  const stateRef = useRef(state);
  const historyInflight = useRef(false);
  stateRef.current = state;
  roomIdRef.current = state.room?.id ?? null;

  // Enter on connect and re-enter after every reconnect.
  useEffect(() => {
    if (!socket || status !== "connected" || stateRef.current.phase === "ended") return undefined;
    let cancelled = false;
    dispatch({ type: "ENTERING" });
    emitWithAck(socket, C2S.ROOM_ENTER, { code }).then((reply) => {
      if (cancelled) return;
      if (reply.ok) {
        enteredRef.current = true;
        dispatch({ type: "SNAPSHOT", payload: reply });
      } else {
        dispatch({ type: "ENTER_FAILED", error: reply.error });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [socket, status, code]);

  // Leave the realtime channel when navigating away (membership is untouched).
  useEffect(
    () => () => {
      if (socket?.connected && enteredRef.current) socket.emit(C2S.ROOM_EXIT, { code });
      enteredRef.current = false;
    },
    [socket, code],
  );

  const isThisRoom = (payload) => payload?.roomId && payload.roomId === roomIdRef.current;
  const on = (event, fn) => useSocketEvent(event, (p) => isThisRoom(p) && fn(p)); // eslint-disable-line react-hooks/rules-of-hooks

  on(S2C.MESSAGE_NEW, (p) => dispatch({ type: "MESSAGE", message: p.message }));
  on(S2C.MESSAGE_EDITED, (p) => dispatch({ type: "EDITED", id: p.id, text: p.text, editedAt: p.editedAt }));
  on(S2C.MESSAGE_DELETED, (p) => dispatch({ type: "DELETED", id: p.id }));
  on(S2C.MESSAGE_EXPIRED, (p) => dispatch({ type: "EXPIRED", ids: p.ids }));
  on(S2C.REACTION_UPDATE, (p) => dispatch({ type: "REACTIONS", messageId: p.messageId, reactions: p.reactions }));
  on(S2C.CHAT_CLEARED, () => dispatch({ type: "CLEARED" }));
  on(S2C.PRESENCE_UPDATE, (p) => dispatch({ type: "PRESENCE", ...p }));
  on(S2C.MEMBERS_UPDATE, (p) => dispatch({ type: "MEMBERS", members: p.members }));
  on(S2C.MEMBER_UPDATED, (p) => dispatch({ type: "MEMBER_UPDATED", member: p.member }));
  on(S2C.ROOM_SETTINGS, (p) => dispatch({ type: "SETTINGS", room: p.room }));
  on(S2C.TYPING_UPDATE, (p) => dispatch({ type: "TYPING", typing: p.typing.filter((t) => t.userId !== user?.id) }));

  useSocketEvent(S2C.ROOM_REMOVED, (p) => {
    if (p.code !== code || suppressRemovalRef.current) return;
    enteredRef.current = false;
    dispatch({ type: "ENDED", ended: { reason: p.reason, roomName: stateRef.current.room?.name } });
  });
  useSocketEvent(S2C.ROOM_DELETED, (p) => {
    if (p.code !== code || suppressRemovalRef.current) return;
    enteredRef.current = false;
    dispatch({ type: "ENDED", ended: { reason: "deleted", roomName: p.name } });
  });

  const send = useCallback(
    async (text, { retryOf, replyTo } = {}) => {
      if (!socket || !user) return;
      if (retryOf) dispatch({ type: "REMOVE_LOCAL", id: retryOf });
      const clientId = crypto.randomUUID();
      dispatch({
        type: "PENDING",
        message: {
          id: `local-${clientId}`,
          clientId,
          type: "user",
          userId: user.id,
          username: user.username,
          displayName: user.displayName ?? null,
          text,
          createdAt: new Date().toISOString(),
          replyTo: replyTo ? { id: replyTo.id, userId: replyTo.userId, username: replyTo.username, displayName: replyTo.displayName, excerpt: replyTo.text?.slice(0, 140) } : null,
          reactions: [],
          pending: true,
        },
      });
      const reply = await emitWithAck(socket, C2S.MESSAGE_SEND, { code, text, clientId, ...(replyTo ? { replyToId: replyTo.id } : {}) });
      if (reply.ok && reply.message) dispatch({ type: "MESSAGE", message: reply.message });
      else dispatch({ type: "SEND_FAILED", clientId, error: reply.error?.message });
    },
    [socket, user, code],
  );

  const edit = useCallback(async (messageId, text) => {
    const reply = await emitWithAck(socket, C2S.MESSAGE_EDIT, { code, messageId, text });
    if (reply.ok) dispatch({ type: "EDITED", id: messageId, text: reply.message.text, editedAt: reply.message.editedAt });
    return reply;
  }, [socket, code]);

  const remove = useCallback(async (messageId) => {
    const reply = await emitWithAck(socket, C2S.MESSAGE_DELETE, { code, messageId });
    if (reply.ok) dispatch({ type: "DELETED", id: messageId });
    return reply;
  }, [socket, code]);

  const react = useCallback(async (messageId, emoji) => {
    const reply = await emitWithAck(socket, C2S.REACTION_TOGGLE, { code, messageId, emoji });
    if (reply.ok) dispatch({ type: "REACTIONS", messageId, reactions: reply.reactions });
    return reply;
  }, [socket, code]);

  /** Searches what is in server memory right now (never a stored history). */
  const search = useCallback((query) => emitWithAck(socket, C2S.MESSAGE_SEARCH, { code, query }), [socket, code]);

  const loadOlder = useCallback(async () => {
    const first = stateRef.current.messages.find((m) => !m.pending && !m.failed);
    if (!first || !stateRef.current.hasMore || historyInflight.current) return;
    historyInflight.current = true;
    try {
      const reply = await emitWithAck(socket, C2S.MESSAGE_HISTORY, { code, beforeId: first.id, limit: 100 });
      if (reply.ok) dispatch({ type: "HISTORY", messages: reply.messages, hasMore: reply.hasMore });
    } finally {
      historyInflight.current = false;
    }
  }, [socket, code]);

  const setTyping = useCallback(
    (isTyping) => {
      if (socket?.connected && enteredRef.current) socket.emit(C2S.TYPING_SET, { code, isTyping });
    },
    [socket, code],
  );

  const clearChat = useCallback(() => emitWithAck(socket, C2S.CHAT_CLEAR, { code }), [socket, code]);
  const discardMessage = useCallback((id) => dispatch({ type: "REMOVE_LOCAL", id }), []);
  const markUnread = useCallback((id) => dispatch({ type: "MARK_UNREAD", id }), []);
  const clearUnread = useCallback(() => dispatch({ type: "CLEAR_UNREAD" }), []);
  const applySettings = useCallback((room) => dispatch({ type: "SETTINGS", room }), []);

  /** Call before the user leaves/deletes this room themselves, so we navigate instead of showing "removed". */
  const expectRemoval = useCallback((expected = true) => {
    suppressRemovalRef.current = expected;
  }, []);

  return {
    ...state,
    send,
    edit,
    remove,
    react,
    search,
    loadOlder,
    setTyping,
    clearChat,
    discardMessage,
    markUnread,
    clearUnread,
    applySettings,
    expectRemoval,
  };
}
