import { LIMITS, SOCKET_LIMITS, type SocketLimitScope } from "../constants";
import type { Deps } from "../deps";
import { AppError, Errors } from "../errors";
import { SlidingWindowLimiter } from "../lib/rateLimiter";
import { logError, securityEvent } from "../securityLog";
import { requireAdmin, requireMembership } from "../services/room.service";
import {
  socketEditSchema,
  socketHistorySchema,
  socketMessageRefSchema,
  socketMessageSchema,
  socketPresenceSchema,
  socketReactionSchema,
  socketRoomRefSchema,
  socketSearchSchema,
  socketTypingSchema,
} from "../validation/schemas";
import { parseOrThrow } from "../validation/validate";
import { roomMembers } from "../db/schema";
import { and, eq } from "drizzle-orm";
import { C2S, S2C, roomChannel } from "./events";
import type { Ack, Io, Sock } from "./io";
import type { Realtime } from "./realtime";
import { listMembers } from "../services/room.service";

export interface HandlerCtx {
  io: Io;
  rt: Realtime;
  deps: Deps;
  /** Per-user socket limits, shared across that user's devices. */
  limiter: SlidingWindowLimiter;
}

const LIMIT_COPY: Partial<Record<SocketLimitScope, string>> = {
  message: "You're sending messages too fast. Wait a moment.",
  enter: "You're opening rooms too quickly. Wait a moment.",
  search: "You're searching too quickly. Wait a moment.",
};

const parsePayload = <S extends Parameters<typeof parseOrThrow>[0]>(schema: S, payload: unknown) =>
  parseOrThrow(schema, payload ?? {}) as import("zod").output<S>;

function enforceLimit(ctx: HandlerCtx, userId: string, scope: SocketLimitScope) {
  const [count, windowMs] = SOCKET_LIMITS[scope];
  if (ctx.limiter.hit(`u:${userId}:${scope}`, count, windowMs)) return;
  securityEvent("rate_limited", { userId, scope });
  throw Errors.rateLimited(LIMIT_COPY[scope] ?? "You're doing that too fast. Wait a moment.");
}

/**
 * Resolves the live runtime of a room this socket has entered. Membership was verified on enter,
 * and kick/ban/leave/delete detach the socket, so an entry here means current access.
 */
function requireEntered(ctx: HandlerCtx, sock: Sock, code: string) {
  const roomId = sock.data.rooms.get(code);
  const runtime = roomId ? ctx.rt.runtimes.get(roomId) : null;
  if (!roomId || !runtime || runtime.disposed || !runtime.isOnline(sock.data.user.id)) throw Errors.notMember();
  return { roomId, runtime };
}

/**
 * Registers an event handler that replies through the acknowledgement callback with either
 * { ok: true, ...result } or { ok: false, error: { code, message } }. Unknown errors are logged
 * without payloads and never leak internals to the client.
 */
function on(sock: Sock, event: string, handler: (payload: unknown) => Promise<Record<string, unknown> | void> | Record<string, unknown> | void) {
  sock.on(event, async (payload: unknown, ack: Ack | undefined) => {
    const reply: Ack = typeof ack === "function" ? ack : () => {};
    try {
      const result = await handler(payload);
      reply({ ok: true, ...(result ?? {}) });
    } catch (err) {
      if (err instanceof AppError) {
        reply({ ok: false, error: { code: err.code, message: err.message } });
      } else {
        logError(`socket ${event}`, err);
        reply({ ok: false, error: { code: "INTERNAL", message: "Something went wrong. Try again." } });
      }
    }
  });
}

// Strip C0/C1 control characters except tab and newline, and cap runs of blank lines.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

function cleanText(raw: string) {
  const text = raw.replace(CONTROL_CHARS, "").replace(/\n{4,}/g, "\n\n\n").trim();
  if (!text) throw Errors.badRequest("Message can't be empty");
  if (text.length > LIMITS.MESSAGE_MAX_LENGTH) throw Errors.badRequest(`Messages can be at most ${LIMITS.MESSAGE_MAX_LENGTH} characters`);
  return text;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function requireUserMessage(runtime: any, messageId: string) {
  const message = runtime.getMessage(messageId);
  if (!message || message.type !== "user") throw Errors.messageNotFound();
  return message;
}

async function snapshot(ctx: HandlerCtx, sock: Sock, room: Awaited<ReturnType<typeof requireMembership>>) {
  const userId = sock.data.user.id;
  const runtime = ctx.rt.runtimes.get(room.id);
  const members = await listMembers(ctx.deps, room, ctx.rt.presenceOf(room.id));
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
    typing: (runtime?.typingList() ?? []).filter((t: { userId: string }) => t.userId !== userId),
  };
}

/** Wires every client -> server event for one authenticated socket. */
export function registerHandlers(ctx: HandlerCtx, sock: Sock) {
  const { rt, io, deps } = ctx;
  const user = () => sock.data.user;

  // ---------- rooms ----------

  on(sock, C2S.ROOM_ENTER, async (payload) => {
    const { code } = parsePayload(socketRoomRefSchema, payload);
    enforceLimit(ctx, user().id, "enter");
    const room = await requireMembership(deps, code, user().id); // throws ROOM_NOT_FOUND / NOT_MEMBER / BANNED

    if (sock.data.rooms.has(code) && rt.runtimes.get(room.id)?.isOnline(user().id)) {
      return snapshot(ctx, sock, room); // reconnect / duplicate enter
    }
    sock.data.rooms.delete(code);

    const { userCameOnline } = rt.attachSocket(sock, room);
    if (sock.data.away) rt.runtimes.get(room.id)?.setAway(sock.id, user().id, true);

    // Close the race with a concurrent kick/ban/leave that removed the membership
    // between the check above and joining the channel.
    const [stillMember] = await deps.db
      .select({ userId: roomMembers.userId })
      .from(roomMembers)
      .where(and(eq(roomMembers.roomId, room.id), eq(roomMembers.userId, user().id)))
      .limit(1);
    if (!stillMember) {
      rt.detachSocket(sock, code);
      throw Errors.notMember();
    }

    rt.announceEntered(room.id, user(), userCameOnline);
    return snapshot(ctx, sock, room);
  });

  on(sock, C2S.ROOM_EXIT, async (payload) => {
    const { code } = parsePayload(socketRoomRefSchema, payload);
    rt.detachSocket(sock, code);
  });

  // Away / active for this connection, across every room it has open.
  on(sock, C2S.PRESENCE_SET, async (payload) => {
    const { away } = parsePayload(socketPresenceSchema, payload);
    enforceLimit(ctx, user().id, "presence");
    sock.data.away = away;
    for (const roomId of sock.data.rooms.values()) {
      if (rt.runtimes.get(roomId)?.setAway(sock.id, user().id, away)) rt.broadcastPresence(roomId);
    }
  });

  sock.onDisconnect(() => {
    for (const code of [...sock.data.rooms.keys()]) rt.detachSocket(sock, code);
  });

  // ---------- messages (runtime memory only) ----------

  on(sock, C2S.MESSAGE_SEND, async (payload) => {
    const { code, text: rawText, clientId, replyToId } = parsePayload(socketMessageSchema, payload);
    const { roomId, runtime } = requireEntered(ctx, sock, code);
    const text = cleanText(rawText);
    if (replyToId) requireUserMessage(runtime, replyToId); // only the id is stored, never a copy of the text
    enforceLimit(ctx, user().id, "message");

    if (runtime.clearTyping(user().id)) rt.broadcastTyping(roomId);
    const message = rt.publishMessage(roomId, rt.buildUserMessage(user(), text, { clientId, replyToId }));
    return { message };
  });

  on(sock, C2S.MESSAGE_EDIT, async (payload) => {
    const { code, messageId, text: rawText } = parsePayload(socketEditSchema, payload);
    const { roomId, runtime } = requireEntered(ctx, sock, code);
    const message = requireUserMessage(runtime, messageId);
    if (message.userId !== user().id) throw Errors.notMessageAuthor();
    const text = cleanText(rawText);
    enforceLimit(ctx, user().id, "mutate");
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

  on(sock, C2S.MESSAGE_DELETE, async (payload) => {
    const { code, messageId } = parsePayload(socketMessageRefSchema, payload);
    const { roomId, runtime } = requireEntered(ctx, sock, code);
    const message = requireUserMessage(runtime, messageId);
    if (message.userId !== user().id) {
      // Moderation: the room admin may remove any message. Verified against the database.
      await requireAdmin(deps, code, user().id).catch(() => {
        throw Errors.notMessageAuthor();
      });
      securityEvent("admin_action", { action: "delete_message", userId: user().id, roomId });
    }
    enforceLimit(ctx, user().id, "mutate");
    runtime.deleteMessage(messageId); // removed from memory entirely
    io.to(roomChannel(roomId)).emit(S2C.MESSAGE_DELETED, { roomId, id: messageId });
  });

  on(sock, C2S.REACTION_TOGGLE, async (payload) => {
    const { code, messageId, emoji } = parsePayload(socketReactionSchema, payload);
    const { roomId, runtime } = requireEntered(ctx, sock, code);
    const message = requireUserMessage(runtime, messageId);
    enforceLimit(ctx, user().id, "mutate");
    const result = runtime.toggleReaction(messageId, user().id, emoji);
    if (!result) throw Errors.badRequest("This message has too many different reactions");
    const reactions = runtime.serialize(message).reactions;
    io.to(roomChannel(roomId)).emit(S2C.REACTION_UPDATE, { roomId, messageId, reactions });
    return { result, reactions };
  });

  /** Searches only what is in runtime memory right now; expired/deleted messages are gone. */
  on(sock, C2S.MESSAGE_SEARCH, async (payload) => {
    const { code, query } = parsePayload(socketSearchSchema, payload);
    const { runtime } = requireEntered(ctx, sock, code);
    enforceLimit(ctx, user().id, "search");
    return { results: runtime.search(query, LIMITS.SEARCH_RESULTS_MAX) };
  });

  on(sock, C2S.MESSAGE_HISTORY, async (payload) => {
    const { code, beforeId, limit } = parsePayload(socketHistorySchema, payload);
    const { runtime } = requireEntered(ctx, sock, code);
    enforceLimit(ctx, user().id, "history");
    const messages = runtime.history(beforeId, limit ?? 100);
    return { messages, hasMore: messages.length > 0 && runtime.hasOlderThan(messages[0].id) };
  });

  on(sock, C2S.TYPING_SET, async (payload) => {
    const { code, isTyping } = parsePayload(socketTypingSchema, payload);
    const { roomId, runtime } = requireEntered(ctx, sock, code);
    enforceLimit(ctx, user().id, "typing");
    if (runtime.setTyping(user(), isTyping, () => rt.broadcastTyping(roomId))) rt.broadcastTyping(roomId);
  });

  on(sock, C2S.CHAT_CLEAR, async (payload) => {
    const { code } = parsePayload(socketRoomRefSchema, payload);
    const { roomId } = requireEntered(ctx, sock, code);
    enforceLimit(ctx, user().id, "admin");
    await requireAdmin(deps, code, user().id); // never trust client-side role information
    rt.clearChat(roomId, user());
    securityEvent("admin_action", { action: "clear_chat", userId: user().id, roomId });
  });
}
