import { LIMITS } from "../../config/constants.js";
import { requireAdmin } from "../../services/room.service.js";
import { Errors } from "../../utils/errors.js";
import { securityEvent } from "../../utils/securityLog.js";
import {
  socketEditSchema,
  socketHistorySchema,
  socketMessageRefSchema,
  socketMessageSchema,
  socketReactionSchema,
  socketRoomRefSchema,
  socketSearchSchema,
  socketTypingSchema,
} from "../../validation/schemas.js";
import { C2S, S2C, roomChannel } from "../events.js";
import { getIo } from "../hub.js";
import { broadcastTyping, buildUserMessage, clearChat, publishMessage } from "../roomRuntime.js";
import { enforceLimit, parsePayload, requireEntered, safeHandler } from "./shared.js";

// Strip C0/C1 control characters except tab and newline, and cap runs of blank lines.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

function cleanText(raw) {
  const text = raw.replace(CONTROL_CHARS, "").replace(/\n{4,}/g, "\n\n\n").trim();
  if (!text) throw Errors.badRequest("Message can't be empty");
  if (text.length > LIMITS.MESSAGE_MAX_LENGTH) {
    throw Errors.badRequest(`Messages can be at most ${LIMITS.MESSAGE_MAX_LENGTH} characters`);
  }
  return text;
}

function requireUserMessage(runtime, messageId) {
  const message = runtime.getMessage(messageId);
  if (!message || message.type !== "user") throw Errors.messageNotFound();
  return message;
}

/**
 * Chat events. Every one resolves the room from this socket's verified entry and takes identity
 * from the authenticated handshake only. All operations act on runtime memory only.
 */
export function registerMessageHandlers(socket) {
  const io = getIo();
  const user = () => socket.data.user;
  const on = (event, fn) => socket.on(event, safeHandler(socket, event, fn));

  on(C2S.MESSAGE_SEND, async (payload) => {
    const { code, text: rawText, clientId, replyToId } = parsePayload(socketMessageSchema, payload);
    const { roomId, runtime } = requireEntered(socket, code);
    const text = cleanText(rawText);
    if (replyToId) requireUserMessage(runtime, replyToId); // only the id is stored, never a copy of the text
    enforceLimit(user().id, "message");

    if (runtime.clearTyping(user().id)) broadcastTyping(roomId);
    const message = publishMessage(roomId, buildUserMessage(user(), text, { clientId, replyToId }));
    return { message };
  });

  on(C2S.MESSAGE_EDIT, async (payload) => {
    const { code, messageId, text: rawText } = parsePayload(socketEditSchema, payload);
    const { roomId, runtime } = requireEntered(socket, code);
    const message = requireUserMessage(runtime, messageId);
    if (message.userId !== user().id) throw Errors.notMessageAuthor();
    const text = cleanText(rawText);
    enforceLimit(user().id, "mutate");
    if (text !== message.text) {
      runtime.editMessage(messageId, text); // replaces text; no edit history
      io.to(roomChannel(roomId)).emit(S2C.MESSAGE_EDITED, {
        roomId,
        id: messageId,
        text,
        editedAt: new Date(message.editedAt).toISOString(),
      });
    }
    return { message: runtime.serialize(message) };
  });

  on(C2S.MESSAGE_DELETE, async (payload) => {
    const { code, messageId } = parsePayload(socketMessageRefSchema, payload);
    const { roomId, runtime } = requireEntered(socket, code);
    const message = requireUserMessage(runtime, messageId);
    const isAuthor = message.userId === user().id;
    if (!isAuthor) {
      // Moderation: the room admin may remove any message. Verified against the database.
      await requireAdmin(code, user().id).catch(() => {
        throw Errors.notMessageAuthor();
      });
      securityEvent("admin_action", { action: "delete_message", userId: user().id, roomId });
    }
    enforceLimit(user().id, "mutate");
    runtime.deleteMessage(messageId); // removed from memory entirely
    io.to(roomChannel(roomId)).emit(S2C.MESSAGE_DELETED, { roomId, id: messageId });
    return {};
  });

  on(C2S.REACTION_TOGGLE, async (payload) => {
    const { code, messageId, emoji } = parsePayload(socketReactionSchema, payload);
    const { roomId, runtime } = requireEntered(socket, code);
    const message = requireUserMessage(runtime, messageId);
    enforceLimit(user().id, "mutate");
    const result = runtime.toggleReaction(messageId, user().id, emoji);
    if (!result) throw Errors.badRequest("This message has too many different reactions");
    const reactions = runtime.serialize(message).reactions;
    io.to(roomChannel(roomId)).emit(S2C.REACTION_UPDATE, { roomId, messageId, reactions });
    return { result, reactions };
  });

  /** Searches only what is in runtime memory right now; expired/deleted messages are gone. */
  on(C2S.MESSAGE_SEARCH, async (payload) => {
    const { code, query } = parsePayload(socketSearchSchema, payload);
    const { runtime } = requireEntered(socket, code);
    enforceLimit(user().id, "search");
    return { results: runtime.search(query, LIMITS.SEARCH_RESULTS_MAX) };
  });

  on(C2S.MESSAGE_HISTORY, async (payload) => {
    const { code, beforeId, limit } = parsePayload(socketHistorySchema, payload);
    const { runtime } = requireEntered(socket, code);
    enforceLimit(user().id, "history");
    const messages = runtime.history(beforeId, limit ?? 100);
    return { messages, hasMore: messages.length > 0 && runtime.hasOlderThan(messages[0].id) };
  });

  on(C2S.TYPING_SET, async (payload) => {
    const { code, isTyping } = parsePayload(socketTypingSchema, payload);
    const { roomId, runtime } = requireEntered(socket, code);
    enforceLimit(user().id, "typing");
    if (runtime.setTyping(user(), isTyping, () => broadcastTyping(roomId))) broadcastTyping(roomId);
    return {};
  });

  on(C2S.CHAT_CLEAR, async (payload) => {
    const { code } = parsePayload(socketRoomRefSchema, payload);
    const { roomId } = requireEntered(socket, code);
    enforceLimit(user().id, "admin");
    await requireAdmin(code, user().id); // never trust client-side role information
    clearChat(roomId, user());
    securityEvent("admin_action", { action: "clear_chat", userId: user().id, roomId });
    return {};
  });
}
