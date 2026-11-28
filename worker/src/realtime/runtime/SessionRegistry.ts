/**
 * sessionId -> Set<socketId>. Lets a revoked session be disconnected everywhere immediately.
 * In memory only; a restart simply drops all sockets anyway.
 */
export class SessionRegistry {
  #sessions = new Map<string, Set<string>>();

  add(sessionId: string, socketId: string) {
    let set = this.#sessions.get(sessionId);
    if (!set) this.#sessions.set(sessionId, (set = new Set()));
    set.add(socketId);
  }

  remove(sessionId: string, socketId: string) {
    const set = this.#sessions.get(sessionId);
    if (!set) return;
    set.delete(socketId);
    if (set.size === 0) this.#sessions.delete(sessionId);
  }

  socketIds(sessionId: string): string[] {
    return [...(this.#sessions.get(sessionId) ?? [])];
  }

  /** Forgets a session and returns the sockets it had. */
  take(sessionId: string): string[] {
    const ids = this.socketIds(sessionId);
    this.#sessions.delete(sessionId);
    return ids;
  }

  size() {
    return this.#sessions.size;
  }
}
