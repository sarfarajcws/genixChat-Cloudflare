import type { Config } from "./config";
import type { Db } from "./db/client";
import type { Passwords } from "./password/client";

/** Everything a service needs. Services are plain functions over this; they never see HTTP or sockets. */
export interface Deps {
  cfg: Config;
  db: Db;
  passwords: Passwords;
  /** Schedules background work that must outlive the response (best effort). */
  waitUntil: (promise: Promise<unknown>) => void;
}

/** What the realtime hub knows about one room right now. Absent room = nobody online. */
export interface PresenceSnapshot {
  onlineCount: number;
  /** userId -> "online" | "away"; offline users are simply missing. */
  statuses: Record<string, "online" | "away">;
}

export type PresenceMap = Record<string, PresenceSnapshot>;
export const NO_PRESENCE: PresenceSnapshot = { onlineCount: 0, statuses: {} };

/** Plain room data that is safe to send to the hub. Never includes the password hash. */
export interface RoomLite {
  id: string;
  code: string;
  name: string;
  maxUsers: number;
  ownerId: string;
  messageTtlSeconds: number | null;
  inviteOnly: boolean;
}

/** The identity fields the hub shows in system messages. */
export interface ActorLite {
  id: string;
  username: string;
  displayName: string | null;
}
