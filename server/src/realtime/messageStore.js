import { runtimeManager } from "./runtime/RoomRuntimeManager.js";

/**
 * Read-only compatibility view over the V3 runtime (RoomRuntimeManager), kept so V2-era
 * diagnostics and tests keep working. Messages exist ONLY in runtime memory; this module
 * stores nothing itself. Do not add persistence anywhere.
 */
export const messageStore = Object.freeze({
  list: (roomId) => runtimeManager.get(roomId)?.listMessages() ?? [],
  size: (roomId) => runtimeManager.get(roomId)?.messageCount ?? 0,
  destroy: (roomId) => runtimeManager.dispose(roomId),
  roomCount: () => runtimeManager.roomCount(),
});
