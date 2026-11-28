import { parse as parseCookie } from "cookie";
import { Server } from "socket.io";
import { SESSION_COOKIE, SOCKET_LIMITS } from "../config/constants.js";
import { env } from "../config/env.js";
import { resolveSession } from "../services/session.service.js";
import { logError, securityEvent } from "../utils/securityLog.js";
import { S2C, userChannel } from "./events.js";
import { registerMessageHandlers } from "./handlers/messageHandlers.js";
import { registerRoomHandlers } from "./handlers/roomHandlers.js";
import { setIo } from "./hub.js";
import { wireRuntimeBroadcasts } from "./roomRuntime.js";
import { runtimeManager } from "./runtime/RoomRuntimeManager.js";
import { sessionRegistry } from "./runtime/SessionRegistry.js";

const MAX_TIMEOUT = 2 ** 31 - 1;

/** WebSocket upgrades bypass CORS, so the Origin is checked explicitly. */
export function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser client; still needs a valid session cookie
  const self = `${req.headers["x-forwarded-proto"] ?? "http"}://${req.headers.host}`;
  const selfTls = `https://${req.headers.host}`;
  return env.clientOrigins.includes(origin) || origin === self || origin === selfTls;
}

export function initSocket(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: env.clientOrigins, credentials: true },
    allowRequest: (req, callback) => {
      const ok = isAllowedOrigin(req);
      if (!ok) securityEvent("socket_origin_rejected", {});
      callback(null, ok);
    },
    maxHttpBufferSize: 16 * 1024, // messages are text-only
    pingInterval: 20_000,
    pingTimeout: 20_000,
    serveClient: false,
  });
  setIo(io);
  wireRuntimeBroadcasts(io);

  // Authenticate every connection from the HTTP-only session cookie against the sessions table.
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookie(socket.handshake.headers.cookie ?? "");
      const resolved = await resolveSession(cookies[SESSION_COOKIE]);
      if (!resolved) return next(new Error("UNAUTHORIZED"));
      socket.data.user = {
        id: resolved.user.id,
        username: resolved.user.username,
        displayName: resolved.user.displayName ?? null,
      };
      socket.data.sessionId = resolved.session.id;
      socket.data.sessionExpiresAt = resolved.session.expiresAt;
      socket.data.rooms = new Map(); // code -> roomId
      socket.data.away = false;
      next();
    } catch (err) {
      logError("socket auth", err);
      next(new Error("UNAUTHORIZED"));
    }
  });

  io.on("connection", (socket) => {
    const { sessionId } = socket.data;
    socket.join(userChannel(socket.data.user.id));
    sessionRegistry.add(sessionId, socket.id);

    // Flood guard: too many events on one connection drops it.
    const [floodLimit, floodWindow] = SOCKET_LIMITS.socketFlood;
    let windowStart = Date.now();
    let count = 0;
    socket.use((_packet, next) => {
      const now = Date.now();
      if (now - windowStart > floodWindow) {
        windowStart = now;
        count = 0;
      }
      if (++count > floodLimit) {
        securityEvent("socket_flood_disconnect", { userId: socket.data.user.id, sessionId });
        socket.disconnect(true);
        return;
      }
      next();
    });

    // Drop the connection when the session expires.
    const ttl = Math.min(socket.data.sessionExpiresAt - Date.now(), MAX_TIMEOUT);
    const expiry = setTimeout(() => {
      socket.emit(S2C.SESSION_EXPIRED);
      socket.disconnect(true);
    }, Math.max(ttl, 0));
    socket.on("disconnect", () => {
      clearTimeout(expiry);
      sessionRegistry.remove(sessionId, socket.id);
    });

    registerRoomHandlers(socket);
    registerMessageHandlers(socket);
  });

  // Process shutdown: every in-memory conversation is destroyed with it, by design.
  const close = io.close.bind(io);
  io.close = (fn) => {
    runtimeManager.disposeAll();
    return close(fn);
  };

  return io;
}
