import { S2C } from "./events.js";
import { getIoOrNull } from "./hub.js";
import { sessionRegistry } from "./runtime/SessionRegistry.js";

/** Immediately disconnects every socket that belongs to a (now revoked) session. */
export function disconnectSessionSockets(sessionId, reason = "revoked") {
  const io = getIoOrNull();
  const ids = sessionRegistry.take(sessionId);
  if (!io) return ids.length;
  for (const socketId of ids) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket) continue;
    socket.emit(S2C.SESSION_REVOKED, { reason });
    socket.disconnect(true);
  }
  return ids.length;
}
