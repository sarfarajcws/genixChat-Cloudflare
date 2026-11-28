import { NO_PRESENCE, type ActorLite, type Deps, type PresenceSnapshot, type RoomLite } from "../deps";
import { listMembers, roomIdsForUser } from "../services/room.service";
import { S2C, roomChannel, userChannel } from "./events";
import type { Io, Sock } from "./io";
import { RoomRuntimeManager } from "./runtime/RoomRuntimeManager";

/**
 * Realtime facade: ties the RoomRuntimeManager (ephemeral state) to the socket channels.
 * REST routes reach it through HubDO's RPC methods after their database change has succeeded.
 *
 * Invariant: a room with zero online users keeps its messages only for the empty-room grace
 * period (EMPTY_ROOM_GRACE_MS, default 15 s); then RoomRuntimeManager.dispose() destroys them.
 * Messages exist ONLY in this object's memory. Never add persistence here.
 */
const RECENT_JOIN_MS = 60_000;

const nameOf = (user: { displayName?: string | null; username: string }) => user.displayName || user.username;

export class Realtime {
  readonly runtimes: RoomRuntimeManager;
  // Suppresses a redundant "came online" notice right after someone joins/creates a room.
  #recentJoins = new Map<string, number>();

  constructor(
    readonly io: Io,
    private deps: Deps,
  ) {
    this.runtimes = new RoomRuntimeManager(deps.cfg.runtime);
    this.runtimes.configure({
      broadcast: (roomId: string, event: string, payload: unknown) => io.to(roomChannel(roomId)).emit(event, payload),
    });
  }

  // ---- helpers ----

  markRecentJoin(roomId: string, userId: string) {
    const now = Date.now();
    for (const [key, at] of this.#recentJoins) if (now - at > RECENT_JOIN_MS) this.#recentJoins.delete(key);
    this.#recentJoins.set(`${roomId}:${userId}`, now);
  }

  #consumeRecentJoin(roomId: string, userId: string) {
    const key = `${roomId}:${userId}`;
    const at = this.#recentJoins.get(key);
    this.#recentJoins.delete(key);
    return at !== undefined && Date.now() - at < RECENT_JOIN_MS;
  }

  live(roomId: string) {
    const runtime = this.runtimes.get(roomId);
    return runtime && !runtime.disposed && runtime.onlineCount > 0 ? runtime : null;
  }

  presenceOf(roomId: string): PresenceSnapshot {
    const runtime = this.runtimes.get(roomId);
    if (!runtime || runtime.disposed) return NO_PRESENCE;
    const statuses: PresenceSnapshot["statuses"] = {};
    for (const id of runtime.onlineUserIds()) statuses[id] = runtime.userStatus(id) === "away" ? "away" : "online";
    return { onlineCount: runtime.onlineCount, statuses };
  }

  // ---------- messages ----------

  buildUserMessage(user: ActorLite, text: string, extra: Record<string, unknown> = {}) {
    return {
      id: crypto.randomUUID(),
      type: "user",
      userId: user.id,
      username: user.username,
      displayName: user.displayName ?? null,
      text,
      ...extra,
    };
  }

  /**
   * Stores a message in the room's runtime and broadcasts it. With nobody online there is no one
   * to deliver to and nothing is retained.
   */
  publishMessage(roomId: string, message: Record<string, unknown>) {
    const runtime = this.live(roomId);
    if (!runtime) return null;
    const { message: stored, trimmedIds } = runtime.addMessage(message);
    if (trimmedIds.length) this.io.to(roomChannel(roomId)).emit(S2C.MESSAGE_EXPIRED, { roomId, ids: trimmedIds, reason: "memory" });
    const serialized = runtime.serialize(stored);
    this.io.to(roomChannel(roomId)).emit(S2C.MESSAGE_NEW, { roomId, message: serialized });
    return serialized;
  }

  /**
   * System notices. `transient` ones (came online / went offline) are delivered but never stored,
   * so presence chatter doesn't crowd the conversation or use memory.
   */
  publishSystem(roomId: string, event: string, text: string, extra: Record<string, unknown> = {}, { transient = false } = {}) {
    const message = { id: crypto.randomUUID(), type: "system", event, text, ...extra };
    if (!transient) return this.publishMessage(roomId, message);
    const runtime = this.live(roomId);
    if (!runtime) return null;
    const serialized = runtime.serialize({ ...message, createdAt: this.runtimes.scheduler.now(), expiresAt: null });
    this.io.to(roomChannel(roomId)).emit(S2C.MESSAGE_NEW, { roomId, message: serialized });
    return serialized;
  }

  // ---------- presence & members ----------

  broadcastPresence(roomId: string) {
    const runtime = this.runtimes.get(roomId);
    if (!runtime || runtime.disposed) return;
    this.io.to(roomChannel(roomId)).emit(S2C.PRESENCE_UPDATE, runtime.presencePayload());
  }

  broadcastTyping(roomId: string) {
    const runtime = this.runtimes.get(roomId);
    if (!runtime || runtime.disposed) return;
    this.io.to(roomChannel(roomId)).emit(S2C.TYPING_UPDATE, { roomId, typing: runtime.typingList() });
  }

  async broadcastMembers(room: Pick<RoomLite, "id" | "ownerId">) {
    if (!this.live(room.id)) return;
    const members = await listMembers(this.deps, room, this.presenceOf(room.id));
    this.io.to(roomChannel(room.id)).emit(S2C.MEMBERS_UPDATE, { roomId: room.id, members });
  }

  notifyRoomsChanged(userIds: string | string[]) {
    const ids = ([] as string[]).concat(userIds);
    if (ids.length) this.io.to(ids.map(userChannel)).emit(S2C.ROOMS_CHANGED);
  }

  /** Registers a socket as viewing a room. */
  attachSocket(sock: Sock, room: { id: string; code: string }) {
    const runtime = this.runtimes.ensure(room); // may throw SERVER_BUSY (memory guard)
    sock.join(roomChannel(room.id));
    sock.data.rooms.set(room.code, room.id);
    return runtime.attach(sock.id, sock.data.user);
  }

  /** A single connection stops viewing a room (navigated away, closed tab, lost network). */
  detachSocket(sock: Sock, code: string) {
    const roomId = sock.data.rooms.get(code);
    if (!roomId) return;
    const user = sock.data.user;
    sock.leave(roomChannel(roomId));
    sock.data.rooms.delete(code);

    const runtime = this.runtimes.get(roomId);
    if (!runtime) return;
    const { userWentOffline } = runtime.detach(sock.id, user.id);
    if (!userWentOffline || !this.live(roomId)) return; // last person left: grace period, then destroyed
    this.broadcastTyping(roomId);
    this.publishSystem(roomId, "offline", `${nameOf(user)} went offline`, { userId: user.id }, { transient: true });
    this.broadcastPresence(roomId);
  }

  /** Called after a socket enters a room. */
  announceEntered(roomId: string, user: ActorLite, userCameOnline: boolean) {
    if (!userCameOnline) return;
    if (!this.#consumeRecentJoin(roomId, user.id)) {
      this.publishSystem(roomId, "online", `${nameOf(user)} came online`, { userId: user.id }, { transient: true });
    }
    this.broadcastPresence(roomId);
  }

  /** Forcibly disconnects every device of a user from a room's realtime channel (no notices). */
  #detachUserSilently(room: RoomLite, userId: string) {
    const runtime = this.runtimes.get(room.id);
    if (!runtime) return;
    for (const socketId of runtime.removeUser(userId)) {
      const sock = this.io.sockets.get(socketId);
      if (!sock) continue;
      sock.leave(roomChannel(room.id));
      sock.data.rooms.delete(room.code);
    }
    this.broadcastTyping(room.id);
  }

  // ---------- membership lifecycle (called after REST changes succeed) ----------

  async onMemberJoined(room: RoomLite, user: ActorLite) {
    this.markRecentJoin(room.id, user.id);
    const runtime = this.live(room.id);
    this.publishSystem(room.id, "join", `${nameOf(user)} joined the room`, { userId: user.id });
    await this.broadcastMembers(room);
    this.notifyRoomsChanged([user.id, ...(runtime?.onlineUserIds() ?? [])]);
  }

  async #onMemberRemoved(room: RoomLite, user: ActorLite, { reason, event, text }: { reason: string; event: string; text: string }) {
    this.#detachUserSilently(room, user.id);
    this.io.to(userChannel(user.id)).emit(S2C.ROOM_REMOVED, { code: room.code, roomId: room.id, reason });
    this.notifyRoomsChanged([user.id, ...(this.runtimes.get(room.id)?.onlineUserIds() ?? [])]);
    if (!this.live(room.id)) return;
    this.publishSystem(room.id, event, text, { userId: user.id });
    this.broadcastPresence(room.id);
    await this.broadcastMembers(room);
  }

  onMemberLeft(room: RoomLite, user: ActorLite) {
    return this.#onMemberRemoved(room, user, { reason: "left", event: "leave", text: `${nameOf(user)} left the room` });
  }

  onMemberKicked(room: RoomLite, user: ActorLite) {
    return this.#onMemberRemoved(room, user, { reason: "kicked", event: "kick", text: `${nameOf(user)} was kicked by the admin` });
  }

  async onMemberBanned(room: RoomLite, user: ActorLite) {
    await this.#onMemberRemoved(room, user, { reason: "banned", event: "ban", text: `${nameOf(user)} was banned by the admin` });
    this.io.to(userChannel(room.ownerId)).emit(S2C.BANS_CHANGED, { roomId: room.id, code: room.code });
  }

  onMemberUnbanned(room: RoomLite, user: ActorLite) {
    this.publishSystem(room.id, "unban", `${nameOf(user)} was unbanned`, { userId: user.id });
    this.io.to(userChannel(room.ownerId)).emit(S2C.BANS_CHANGED, { roomId: room.id, code: room.code });
  }

  onRoomDeleted(room: RoomLite, memberIds: string[]) {
    // Everyone viewing the room, plus every former member's other devices / Home screen.
    this.io.to([roomChannel(room.id), ...memberIds.map(userChannel)]).emit(S2C.ROOM_DELETED, {
      roomId: room.id,
      code: room.code,
      name: room.name,
    });
    const runtime = this.runtimes.get(room.id);
    for (const socketId of runtime?.socketIds() ?? []) {
      const sock = this.io.sockets.get(socketId);
      if (!sock) continue;
      sock.leave(roomChannel(room.id));
      sock.data.rooms.delete(room.code);
    }
    this.runtimes.dispose(room.id); // no grace: the room is gone
    this.notifyRoomsChanged(memberIds);
  }

  clearChat(roomId: string, adminUser: ActorLite) {
    this.runtimes.get(roomId)?.clearMessages();
    this.io.to(roomChannel(roomId)).emit(S2C.CHAT_CLEARED, { roomId });
    this.publishSystem(roomId, "clear", `${nameOf(adminUser)} cleared the chat`, { userId: adminUser.id });
  }

  /** Room settings changed by the admin: update the live runtime (lifetimes are server-enforced) and tell everyone. */
  onRoomSettingsChanged(room: RoomLite, changes: string[], admin: ActorLite) {
    const runtime = this.runtimes.get(room.id);
    if (runtime && !runtime.disposed) {
      runtime.applySettings({
        name: room.name,
        ...(changes.includes("messageTtlSeconds") ? { messageTtlSeconds: room.messageTtlSeconds } : {}),
      });
    }
    this.io.to(roomChannel(room.id)).emit(S2C.ROOM_SETTINGS, { roomId: room.id, room: publicRoomSettings(room) });
    const who = nameOf(admin);
    if (changes.includes("messageTtlSeconds")) {
      this.publishSystem(
        room.id,
        "settings",
        `${who} set messages to disappear ${room.messageTtlSeconds ? `after ${formatTtl(room.messageTtlSeconds)}` : "when everyone leaves"}`,
      );
    }
    if (changes.includes("name")) this.publishSystem(room.id, "settings", `${who} renamed the room to "${room.name}"`);
    if (changes.includes("inviteOnly")) {
      this.publishSystem(room.id, "settings", room.inviteOnly ? `${who} made the room invite-only` : `${who} allowed joining with the room password`);
    }
    if (changes.includes("maxUsers")) this.publishSystem(room.id, "settings", `${who} changed the room capacity to ${room.maxUsers}`);
    this.notifyRoomsChanged(runtime?.onlineUserIds() ?? []);
  }

  onInvitesChanged(room: RoomLite) {
    this.io.to(userChannel(room.ownerId)).emit(S2C.INVITES_CHANGED, { roomId: room.id, code: room.code });
  }

  /** Display name / avatar changed: refresh connected sockets and every active room the user belongs to. */
  async onProfileChanged(user: ActorLite & { avatar: unknown }) {
    for (const id of this.io.socketIdsIn(userChannel(user.id))) {
      const sock = this.io.sockets.get(id);
      if (sock) sock.data.user = { ...sock.data.user, displayName: user.displayName ?? null };
    }
    const member = { userId: user.id, displayName: user.displayName ?? null, avatar: user.avatar };
    for (const roomId of await roomIdsForUser(this.deps, user.id)) {
      const runtime = this.runtimes.get(roomId);
      if (!runtime || runtime.disposed) continue;
      runtime.updateUser(user);
      this.io.to(roomChannel(roomId)).emit(S2C.MEMBER_UPDATED, { roomId, member });
    }
  }
}

export const formatTtl = (seconds: number | null) => {
  if (!seconds) return "until everyone leaves";
  if (seconds % 86_400 === 0) return `${seconds / 86_400} day${seconds === 86_400 ? "" : "s"}`;
  if (seconds % 3600 === 0) return `${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`;
  if (seconds % 60 === 0) return `${seconds / 60} minute${seconds === 60 ? "" : "s"}`;
  return `${seconds} seconds`;
};

export const publicRoomSettings = (room: RoomLite) => ({
  name: room.name,
  maxUsers: room.maxUsers,
  messageTtlSeconds: room.messageTtlSeconds ?? null,
  inviteOnly: Boolean(room.inviteOnly),
});
