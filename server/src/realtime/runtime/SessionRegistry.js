/**
 * sessionId -> Set<socketId>. Lets a revoked session be disconnected everywhere immediately.
 * In memory only (single instance); a restart simply drops all sockets anyway.
 */
export class SessionRegistry {
  #sessions = new Map();

  add(sessionId, socketId) {
    let set = this.#sessions.get(sessionId);
    if (!set) {
      set = new Set();
      this.#sessions.set(sessionId, set);
    }
    set.add(socketId);
  }

  remove(sessionId, socketId) {
    const set = this.#sessions.get(sessionId);
    if (!set) return;
    set.delete(socketId);
    if (set.size === 0) this.#sessions.delete(sessionId);
  }

  socketIds(sessionId) {
    return [...(this.#sessions.get(sessionId) ?? [])];
  }

  /** Forgets a session and returns the sockets it had. */
  take(sessionId) {
    const ids = this.socketIds(sessionId);
    this.#sessions.delete(sessionId);
    return ids;
  }

  size() {
    return this.#sessions.size;
  }
}

export const sessionRegistry = new SessionRegistry();
