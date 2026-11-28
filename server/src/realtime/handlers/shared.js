import { SOCKET_LIMITS } from "../../config/constants.js";
import { AppError, Errors } from "../../utils/errors.js";
import { SlidingWindowLimiter } from "../../utils/rateLimiter.js";
import { logError, securityEvent } from "../../utils/securityLog.js";
import { parseOrThrow } from "../../validation/validate.js";
import { runtimeManager } from "../runtime/RoomRuntimeManager.js";

export const parsePayload = (schema, payload) => parseOrThrow(schema, payload ?? {});

/** Per-user socket limits, shared across that user's devices. */
export const socketLimiter = new SlidingWindowLimiter();

const LIMIT_COPY = {
  message: "You're sending messages too fast. Wait a moment.",
  enter: "You're opening rooms too quickly. Wait a moment.",
  search: "You're searching too quickly. Wait a moment.",
};

export function enforceLimit(userId, scope) {
  const [count, windowMs] = SOCKET_LIMITS[scope];
  if (socketLimiter.hit(`u:${userId}:${scope}`, count, windowMs)) return;
  securityEvent("rate_limited", { userId, scope });
  throw Errors.rateLimited(LIMIT_COPY[scope] ?? "You're doing that too fast. Wait a moment.");
}

/**
 * Resolves the live runtime of a room this socket has entered. Membership was verified on enter,
 * and kick/ban/leave/delete detach the socket, so an entry here means current access.
 */
export function requireEntered(socket, code) {
  const roomId = socket.data.rooms.get(code);
  const runtime = roomId ? runtimeManager.get(roomId) : null;
  if (!runtime || runtime.disposed || !runtime.isOnline(socket.data.user.id)) throw Errors.notMember();
  return { roomId, runtime };
}

/**
 * Wraps a socket event handler: runs it, and replies through the acknowledgement callback
 * with either { ok: true, ...result } or { ok: false, error: { code, message } }.
 * Unknown errors are logged without payloads and never leak internals to the client.
 */
export function safeHandler(socket, event, handler) {
  return async (payload, ack) => {
    const reply = typeof ack === "function" ? ack : () => {};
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
  };
}
