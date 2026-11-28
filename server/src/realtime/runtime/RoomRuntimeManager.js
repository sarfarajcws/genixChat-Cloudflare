import { env } from "../../config/env.js";
import { Errors } from "../../utils/errors.js";
import { RoomRuntime } from "./RoomRuntime.js";

/** Real timers, unref'd so they never keep the process alive. */
export const realScheduler = Object.freeze({
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  },
  clearTimeout: (t) => clearTimeout(t),
});

/**
 * Owns every active RoomRuntime (the only place ephemeral conversation state exists).
 *
 * - One runtime per room with at least one online user, or inside its empty-room grace period.
 * - dispose(roomId) is the single teardown path: messages, typing, timers and socket references go.
 * - Memory guards: per-room message cap, a global message budget and a maximum number of rooms.
 *
 * Isolated from Prisma: runtimes never read or write the database.
 */
export class RoomRuntimeManager {
  #rooms = new Map(); // roomId -> RoomRuntime
  #total = 0;
  #broadcast = () => {};
  scheduler = realScheduler;
  options = { ...env.runtime };

  /** Test hook / wiring: override options, scheduler or broadcaster. */
  configure({ scheduler, broadcast, ...options } = {}) {
    if (scheduler) this.scheduler = scheduler;
    if (broadcast) this.#broadcast = broadcast;
    Object.assign(this.options, options);
    return this;
  }

  get(roomId) {
    return this.#rooms.get(roomId);
  }

  has(roomId) {
    return this.#rooms.has(roomId);
  }

  /** Returns the room's runtime, creating it if needed. */
  ensure(room) {
    let runtime = this.#rooms.get(room.id);
    if (runtime) return runtime;
    if (this.#rooms.size >= this.options.maxRooms) throw Errors.serverBusy();
    runtime = new RoomRuntime(this, room);
    this.#rooms.set(room.id, runtime);
    return runtime;
  }

  /** Destroys a room's runtime and everything in it. Idempotent. */
  dispose(roomId) {
    const runtime = this.#rooms.get(roomId);
    if (!runtime) return false;
    this.#rooms.delete(roomId);
    runtime._dispose();
    return true;
  }

  /** Server shutdown: every conversation disappears with the process, by design. */
  disposeAll() {
    for (const roomId of [...this.#rooms.keys()]) this.dispose(roomId);
  }

  roomCount() {
    return this.#rooms.size;
  }

  totalMessageCount() {
    return this.#total;
  }

  runtimes() {
    return this.#rooms.values();
  }

  // ---- internal hooks used by RoomRuntime ----

  _adjustTotal(delta) {
    this.#total += delta;
    if (delta > 0 && this.#total > this.options.maxMessagesTotal) this.#enforceGlobalBudget();
  }

  /** Over the global budget: trim the oldest messages of the largest room until back under it. */
  #enforceGlobalBudget() {
    while (this.#total > this.options.maxMessagesTotal) {
      let largest = null;
      for (const r of this.#rooms.values()) if (!largest || r.messageCount > largest.messageCount) largest = r;
      if (!largest || largest.messageCount === 0) return;
      const ids = largest.trimOldest(Math.min(this.#total - this.options.maxMessagesTotal, largest.messageCount));
      this._emitExpired(largest, ids, "memory");
    }
  }

  _emitExpired(runtime, ids, reason) {
    if (ids.length) this.#broadcast(runtime.roomId, "message:expired", { roomId: runtime.roomId, ids, reason });
  }

  _broadcast(roomId, event, payload) {
    this.#broadcast(roomId, event, payload);
  }
}

export const runtimeManager = new RoomRuntimeManager();
