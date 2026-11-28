import type { HubDO } from "../do/HubDO";
import { NO_PRESENCE, type ActorLite, type PresenceMap, type PresenceSnapshot, type RoomLite } from "../deps";
import { logError } from "../securityLog";

/**
 * REST-side handle to the realtime hub. Realtime is a best-effort side effect of a database change
 * that has already succeeded, so failures are logged and swallowed rather than failing the request.
 */
export class HubClient {
  #stub: DurableObjectStub<HubDO>;

  constructor(ns: DurableObjectNamespace<HubDO>) {
    this.#stub = ns.get(ns.idFromName("global"));
  }

  async #safe<T>(label: string, fallback: T, run: (hub: DurableObjectStub<HubDO>) => Promise<T>): Promise<T> {
    try {
      return await run(this.#stub);
    } catch (err) {
      logError(`hub ${label}`, err);
      return fallback;
    }
  }

  presence(roomIds: string[]): Promise<PresenceMap> {
    return this.#safe("presence", {} as PresenceMap, (h) => h.presence(roomIds));
  }

  async presenceOf(roomId: string): Promise<PresenceSnapshot> {
    return (await this.presence([roomId]))[roomId] ?? NO_PRESENCE;
  }

  markRecentJoin(roomId: string, userId: string) {
    return this.#safe("markRecentJoin", undefined, (h) => h.markRecentJoin(roomId, userId));
  }

  notifyRoomsChanged(userIds: string[]) {
    return this.#safe("notifyRoomsChanged", undefined, (h) => h.notifyRoomsChanged(userIds));
  }

  onMemberJoined(room: RoomLite, user: ActorLite) {
    return this.#safe("onMemberJoined", undefined, (h) => h.onMemberJoined(room, user));
  }

  onMemberLeft(room: RoomLite, user: ActorLite) {
    return this.#safe("onMemberLeft", undefined, (h) => h.onMemberLeft(room, user));
  }

  onMemberKicked(room: RoomLite, user: ActorLite) {
    return this.#safe("onMemberKicked", undefined, (h) => h.onMemberKicked(room, user));
  }

  onMemberBanned(room: RoomLite, user: ActorLite) {
    return this.#safe("onMemberBanned", undefined, (h) => h.onMemberBanned(room, user));
  }

  onMemberUnbanned(room: RoomLite, user: ActorLite) {
    return this.#safe("onMemberUnbanned", undefined, (h) => h.onMemberUnbanned(room, user));
  }

  onRoomDeleted(room: RoomLite, memberIds: string[]) {
    return this.#safe("onRoomDeleted", undefined, (h) => h.onRoomDeleted(room, memberIds));
  }

  onRoomSettingsChanged(room: RoomLite, changes: string[], admin: ActorLite) {
    return this.#safe("onRoomSettingsChanged", undefined, (h) => h.onRoomSettingsChanged(room, changes, admin));
  }

  onInvitesChanged(room: RoomLite) {
    return this.#safe("onInvitesChanged", undefined, (h) => h.onInvitesChanged(room));
  }

  onProfileChanged(user: ActorLite & { avatar: unknown }) {
    return this.#safe("onProfileChanged", undefined, (h) => h.onProfileChanged(user));
  }

  disconnectSessions(sessionIds: string[], reason = "revoked") {
    if (!sessionIds.length) return Promise.resolve(0);
    return this.#safe("disconnectSessions", 0, (h) => h.disconnectSessions(sessionIds, reason));
  }
}
