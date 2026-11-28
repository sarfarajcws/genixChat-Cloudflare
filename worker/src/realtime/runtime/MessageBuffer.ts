// @ts-nocheck -- verbatim port of the unit-tested V3 runtime (pure logic, no I/O); see test/runtime.unit.test.ts
/**
 * EPHEMERAL MESSAGE BUFFER — ordered, in-memory only.
 *
 * Insertion order is creation order (JS Map preserves it), so the oldest message is always the
 * first entry. Message expiry times are monotonic in insertion order (see RoomRuntime.applyTtl),
 * which lets a room expire messages by only ever looking at the head: one timer per room,
 * no per-message timers.
 *
 * Never persisted, never logged. Do not add storage here.
 */
export class MessageBuffer {
  #map = new Map(); // id -> message
  #onSizeChange;

  constructor(onSizeChange = () => {}) {
    this.#onSizeChange = onSizeChange;
  }

  get size() {
    return this.#map.size;
  }

  append(message) {
    this.#map.set(message.id, message);
    this.#onSizeChange(1);
    return message;
  }

  get(id) {
    return this.#map.get(id);
  }

  delete(id) {
    const message = this.#map.get(id);
    if (!message) return undefined;
    this.#map.delete(id);
    this.#onSizeChange(-1);
    scrub(message);
    return message;
  }

  oldest() {
    for (const message of this.#map.values()) return message;
    return undefined;
  }

  /** Removes and returns the ids of the oldest `count` messages. */
  dropOldest(count = 1) {
    const ids = [];
    for (const [id, message] of this.#map) {
      if (ids.length >= count) break;
      this.#map.delete(id);
      scrub(message);
      ids.push(id);
    }
    if (ids.length) this.#onSizeChange(-ids.length);
    return ids;
  }

  /** Removes every message whose expiresAt <= now, from the head. @returns removed ids */
  popExpired(now) {
    const ids = [];
    for (const [id, message] of this.#map) {
      if (message.expiresAt === null || message.expiresAt > now) break;
      this.#map.delete(id);
      scrub(message);
      ids.push(id);
    }
    if (ids.length) this.#onSizeChange(-ids.length);
    return ids;
  }

  /** Earliest expiry time (ms) in the buffer, or null when nothing is timed. */
  nextExpiry() {
    return this.oldest()?.expiresAt ?? null;
  }

  values() {
    return this.#map.values();
  }

  list() {
    return [...this.#map.values()];
  }

  latest(limit) {
    const all = this.list();
    return all.length > limit ? all.slice(all.length - limit) : all;
  }

  /** Up to `limit` messages created before the message `beforeId` (oldest first). */
  before(beforeId, limit) {
    const all = this.list();
    const idx = all.findIndex((m) => m.id === beforeId);
    if (idx <= 0) return [];
    return all.slice(Math.max(0, idx - limit), idx);
  }

  /** Case-insensitive substring search over user messages, newest first. */
  search(query, limit) {
    const needle = query.toLocaleLowerCase();
    const hits = [];
    const all = this.list();
    for (let i = all.length - 1; i >= 0 && hits.length < limit; i--) {
      const m = all[i];
      if (m.type === "user" && m.text.toLocaleLowerCase().includes(needle)) hits.push(m);
    }
    return hits;
  }

  /** Irreversibly discards every message. */
  clear() {
    const n = this.#map.size;
    for (const message of this.#map.values()) scrub(message);
    this.#map.clear();
    if (n) this.#onSizeChange(-n);
    return n;
  }
}

/** Drops content references from a removed message object (it may still be referenced briefly elsewhere). */
function scrub(message) {
  message.text = "";
  message.reactions?.clear();
}
