// @ts-nocheck -- verbatim port of the unit-tested V3 runtime (pure logic, no I/O); see test/runtime.unit.test.ts
import { LIMITS } from "../../constants";
import { MessageBuffer } from "./MessageBuffer";

const MAX_TIMEOUT = 2 ** 31 - 1;

/**
 * All ephemeral state of ONE active room: presence, typing, messages (with replies and
 * reactions), timers and a snapshot of the room settings it needs.
 *
 * Owned by RoomRuntimeManager. Teardown goes exclusively through dispose().
 * Nothing in here is ever persisted.
 *
 * Message object (runtime only):
 *   { id, type: "user"|"system", userId, username, displayName, text, createdAt, expiresAt,
 *     editedAt, replyToId, reactions: Map<emoji, Set<userId>>, clientId, event? }
 * Times are epoch milliseconds; expiresAt === null means "until everyone leaves".
 */
export class RoomRuntime {
  /** userId -> { user: {id, username, displayName}, sockets: Map<socketId, { away: boolean }> } */
  #presence = new Map();
  /** userId -> { user, timer } */
  #typing = new Map();
  #buffer;
  #expiryTimer = null;
  #expiryAt = null;
  #graceTimer = null;
  #manager;
  disposed = false;

  constructor(manager, room) {
    this.#manager = manager;
    this.roomId = room.id;
    this.code = room.code;
    this.settings = {
      ownerId: room.ownerId,
      name: room.name,
      messageTtlSeconds: room.messageTtlSeconds ?? null,
    };
    this.#buffer = new MessageBuffer((delta) => manager._adjustTotal(delta));
  }

  get #scheduler() {
    return this.#manager.scheduler;
  }

  get messageCount() {
    return this.#buffer.size;
  }

  get inGrace() {
    return this.#graceTimer !== null;
  }

  // ---------------------------------------------------------------- presence

  /** @returns {{ userCameOnline: boolean }} */
  attach(socketId, user) {
    this.#assertAlive();
    this.#cancelGrace();
    let entry = this.#presence.get(user.id);
    const userCameOnline = !entry;
    if (!entry) {
      entry = { user: { id: user.id, username: user.username, displayName: user.displayName ?? null }, sockets: new Map() };
      this.#presence.set(user.id, entry);
    }
    entry.sockets.set(socketId, { away: false });
    return { userCameOnline };
  }

  /** Removes one connection. @returns {{ userWentOffline: boolean, roomEmpty: boolean }} */
  detach(socketId, userId) {
    const entry = this.#presence.get(userId);
    if (!entry || !entry.sockets.delete(socketId)) {
      return { userWentOffline: false, roomEmpty: this.#presence.size === 0 };
    }
    const userWentOffline = entry.sockets.size === 0;
    if (userWentOffline) {
      this.#presence.delete(userId);
      this.clearTyping(userId);
    }
    const roomEmpty = this.#presence.size === 0;
    if (roomEmpty) this.#startGrace();
    return { userWentOffline, roomEmpty };
  }

  /** Removes every connection a user has here. @returns {string[]} removed socket ids */
  removeUser(userId) {
    const entry = this.#presence.get(userId);
    if (!entry) return [];
    this.#presence.delete(userId);
    this.clearTyping(userId);
    if (this.#presence.size === 0) this.#startGrace();
    return [...entry.sockets.keys()];
  }

  /** Marks one connection away/active. @returns {boolean} whether the user's visible status changed */
  setAway(socketId, userId, away) {
    const entry = this.#presence.get(userId);
    const conn = entry?.sockets.get(socketId);
    if (!conn || conn.away === away) return false;
    const before = this.userStatus(userId);
    conn.away = away;
    return before !== this.userStatus(userId);
  }

  /** online (any active device) | away (all devices away) | offline */
  userStatus(userId) {
    const entry = this.#presence.get(userId);
    if (!entry) return "offline";
    for (const conn of entry.sockets.values()) if (!conn.away) return "online";
    return "away";
  }

  updateUser(user) {
    const entry = this.#presence.get(user.id);
    if (entry) entry.user = { ...entry.user, displayName: user.displayName ?? null };
  }

  isOnline(userId) {
    return this.#presence.has(userId);
  }

  get onlineCount() {
    return this.#presence.size;
  }

  onlineUserIds() {
    return [...this.#presence.keys()];
  }

  awayUserIds() {
    return this.onlineUserIds().filter((id) => this.userStatus(id) === "away");
  }

  socketIds() {
    return [...this.#presence.values()].flatMap((e) => [...e.sockets.keys()]);
  }

  presencePayload() {
    return {
      roomId: this.roomId,
      onlineUserIds: this.onlineUserIds(),
      awayUserIds: this.awayUserIds(),
      onlineCount: this.onlineCount,
    };
  }

  // ---------------------------------------------------------------- typing

  /** @returns {boolean} whether the visible typing list changed */
  setTyping(user, isTyping, onExpire) {
    const existing = this.#typing.get(user.id);
    if (existing) this.#scheduler.clearTimeout(existing.timer);
    if (!isTyping) {
      if (!existing) return false;
      this.#typing.delete(user.id);
      return true;
    }
    if (!this.#presence.has(user.id)) return false;
    const timer = this.#scheduler.setTimeout(() => {
      if (this.clearTyping(user.id)) onExpire?.();
    }, LIMITS.TYPING_TIMEOUT_MS);
    this.#typing.set(user.id, { user: { id: user.id, username: user.username, displayName: user.displayName ?? null }, timer });
    return !existing;
  }

  clearTyping(userId) {
    const existing = this.#typing.get(userId);
    if (!existing) return false;
    this.#scheduler.clearTimeout(existing.timer);
    this.#typing.delete(userId);
    return true;
  }

  typingList() {
    return [...this.#typing.values()].map(({ user }) => ({
      userId: user.id,
      username: user.username,
      displayName: user.displayName,
    }));
  }

  // ---------------------------------------------------------------- messages

  /**
   * Stores a message with its server-authoritative expiry.
   * @returns {{ message, trimmedIds: string[] }}
   */
  addMessage(message) {
    this.#assertAlive();
    const now = this.#scheduler.now();
    message.createdAt ??= now;
    const ttl = this.settings.messageTtlSeconds;
    message.expiresAt = ttl ? message.createdAt + ttl * 1000 : null;
    message.editedAt ??= null;
    message.replyToId ??= null;
    message.reactions ??= new Map();
    this.#buffer.append(message);

    // Memory safety guard (not a product limit): keep the newest messages.
    const over = this.#buffer.size - this.#manager.options.maxMessagesPerRoom;
    const trimmedIds = over > 0 ? this.#buffer.dropOldest(over) : [];
    // Expiry is monotonic in buffer order, so only a changed head needs a new timer.
    if (this.#expiryAt === null || trimmedIds.length) this.#scheduleExpiry();
    return { message, trimmedIds };
  }

  getMessage(id) {
    return this.#buffer.get(id);
  }

  editMessage(id, text) {
    const message = this.#buffer.get(id);
    if (!message) return null;
    message.text = text; // no edit history is kept
    message.editedAt = this.#scheduler.now();
    return message;
  }

  deleteMessage(id) {
    const removed = this.#buffer.delete(id);
    if (removed) this.#scheduleExpiry();
    return Boolean(removed);
  }

  /** @returns {"added"|"removed"|null} */
  toggleReaction(id, userId, emoji) {
    const message = this.#buffer.get(id);
    if (!message) return null;
    let users = message.reactions.get(emoji);
    if (users?.has(userId)) {
      users.delete(userId);
      if (users.size === 0) message.reactions.delete(emoji);
      return "removed";
    }
    if (!users) {
      if (message.reactions.size >= LIMITS.REACTIONS_PER_MESSAGE_MAX) return null;
      users = new Set();
      message.reactions.set(emoji, users);
    }
    users.add(userId);
    return "added";
  }

  clearMessages() {
    const n = this.#buffer.clear();
    this.#scheduleExpiry();
    return n;
  }

  /** Drops the `count` oldest messages (global memory budget). @returns removed ids */
  trimOldest(count) {
    const ids = this.#buffer.dropOldest(count);
    this.#scheduleExpiry();
    return ids;
  }

  /**
   * Applies new settings. A shorter lifetime also shortens existing messages
   * (expiresAt = min(current, createdAt + ttl)); a longer one never extends them.
   * This keeps expiry monotonic in buffer order, so head-only expiry stays correct.
   * @returns {string[]} ids that expired immediately because of a shorter lifetime
   */
  applySettings({ name, messageTtlSeconds }) {
    if (name !== undefined) this.settings.name = name;
    if (messageTtlSeconds === undefined) return [];
    this.settings.messageTtlSeconds = messageTtlSeconds ?? null;
    if (messageTtlSeconds) {
      const ms = messageTtlSeconds * 1000;
      for (const m of this.#buffer.values()) {
        const cap = m.createdAt + ms;
        if (m.expiresAt === null || m.expiresAt > cap) m.expiresAt = cap;
      }
    }
    return this.sweep();
  }

  /** Removes expired messages and notifies clients. Server-authoritative. @returns removed ids */
  sweep(now = this.#scheduler.now()) {
    if (this.disposed) return [];
    const ids = this.#buffer.popExpired(now);
    if (ids.length) this.#manager._emitExpired(this, ids, "expired");
    this.#scheduleExpiry();
    return ids;
  }

  #scheduleExpiry() {
    if (this.#expiryTimer) this.#scheduler.clearTimeout(this.#expiryTimer);
    this.#expiryTimer = null;
    this.#expiryAt = null;
    if (this.disposed) return;
    const next = this.#buffer.nextExpiry();
    if (next === null) return;
    const delay = Math.min(Math.max(next - this.#scheduler.now(), 0), MAX_TIMEOUT);
    this.#expiryAt = next;
    this.#expiryTimer = this.#scheduler.setTimeout(() => {
      this.#expiryTimer = null;
      this.#expiryAt = null;
      this.sweep();
    }, delay);
  }

  /** Test/diagnostic: when the next expiry sweep will run (ms epoch) or null. */
  get nextExpiryAt() {
    return this.#expiryAt;
  }

  // ---------------------------------------------------------------- views

  serialize(message) {
    if (message.type === "system") {
      return {
        id: message.id,
        type: "system",
        event: message.event,
        text: message.text,
        userId: message.userId ?? null,
        createdAt: new Date(message.createdAt).toISOString(),
        expiresAt: message.expiresAt ? new Date(message.expiresAt).toISOString() : null,
      };
    }
    return {
      id: message.id,
      type: "user",
      userId: message.userId,
      username: message.username,
      displayName: message.displayName ?? null,
      text: message.text,
      createdAt: new Date(message.createdAt).toISOString(),
      expiresAt: message.expiresAt ? new Date(message.expiresAt).toISOString() : null,
      editedAt: message.editedAt ? new Date(message.editedAt).toISOString() : null,
      replyTo: message.replyToId ? this.#replyStub(message.replyToId) : null,
      reactions: [...message.reactions].map(([emoji, users]) => ({ emoji, userIds: [...users] })),
      ...(message.clientId ? { clientId: message.clientId } : {}),
    };
  }

  /**
   * Resolved live at send time from the parent still in memory. The reply itself stores
   * only replyToId, so the parent's text never outlives the parent.
   */
  #replyStub(id) {
    const parent = this.#buffer.get(id);
    if (!parent || parent.type !== "user") return { id, unavailable: true };
    return {
      id,
      userId: parent.userId,
      username: parent.username,
      displayName: parent.displayName ?? null,
      excerpt: parent.text.slice(0, LIMITS.REPLY_EXCERPT_LENGTH),
    };
  }

  snapshotMessages(limit = this.#manager.options.snapshotMessageLimit) {
    return this.#buffer.latest(limit).map((m) => this.serialize(m));
  }

  hasOlderThan(id) {
    return this.#buffer.oldest()?.id !== id && this.#buffer.size > 0;
  }

  history(beforeId, limit) {
    return this.#buffer.before(beforeId, limit).map((m) => this.serialize(m));
  }

  search(query, limit) {
    return this.#buffer.search(query, limit).map((m) => this.serialize(m));
  }

  /** Test/diagnostic helper: raw runtime messages (serialized copies). */
  listMessages() {
    return this.#buffer.list().map((m) => this.serialize(m));
  }

  // ---------------------------------------------------------------- lifecycle

  #startGrace() {
    if (this.disposed || this.#graceTimer) return;
    const ms = this.#manager.options.emptyRoomGraceMs;
    if (ms <= 0) {
      this.#manager.dispose(this.roomId);
      return;
    }
    this.#graceTimer = this.#scheduler.setTimeout(() => {
      this.#graceTimer = null;
      if (this.#presence.size === 0) this.#manager.dispose(this.roomId);
    }, ms);
  }

  #cancelGrace() {
    if (!this.#graceTimer) return;
    this.#scheduler.clearTimeout(this.#graceTimer);
    this.#graceTimer = null;
  }

  #assertAlive() {
    if (this.disposed) throw new Error("RoomRuntime used after dispose");
  }

  /**
   * THE single teardown path. Destroys every message and all temporary state.
   * Called by RoomRuntimeManager only.
   */
  _dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.#cancelGrace();
    if (this.#expiryTimer) this.#scheduler.clearTimeout(this.#expiryTimer);
    this.#expiryTimer = null;
    this.#expiryAt = null;
    for (const { timer } of this.#typing.values()) this.#scheduler.clearTimeout(timer);
    this.#typing.clear();
    this.#buffer.clear();
    this.#presence.clear();
  }
}
