/**
 * Drizzle mapping of the EXISTING Neon tables created by the Prisma migrations in server/prisma/.
 * This file describes the database; it never creates or alters it (no drizzle-kit push/migrate).
 *
 * PRIVACY PRINCIPLE (unchanged): chat messages are NEVER stored in the database. There is
 * intentionally no message / history / reaction table here. Do not add one.
 *
 * Prisma generated ids and `updated_at` values in the client, so the database has no default for
 * them: the app supplies them ($defaultFn / $onUpdate below).
 */
import {
  boolean,
  char,
  customType,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/**
 * PostgreSQL bytea <-> Uint8Array. Neon's HTTP driver decodes bytea itself (to a Buffer, which is
 * a Uint8Array); hex text is handled too so the mapping also works with other drivers.
 */
export const bytea = customType<{ data: Uint8Array; driverData: string | Uint8Array }>({
  dataType: () => "bytea",
  toDriver: (value) => `\\x${[...value].map((b) => b.toString(16).padStart(2, "0")).join("")}`,
  fromDriver: (value) => {
    if (typeof value !== "string") return new Uint8Array(value);
    const hex = value.startsWith("\\x") ? value.slice(2) : value;
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return out;
  },
});

const ts = (name: string) => timestamp(name, { precision: 3, mode: "date" });
/** App-side UTC "now": never depend on the database session time zone for these columns. */
const nowCol = (name: string) => ts(name).notNull().$defaultFn(() => new Date());
const newId = () => crypto.randomUUID();

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    username: varchar("username", { length: 24 }).notNull(),
    usernameNormalized: varchar("username_normalized", { length: 24 }).notNull(),
    passwordHash: text("password_hash").notNull(),
    displayName: varchar("display_name", { length: 32 }),
    avatarPreset: varchar("avatar_preset", { length: 16 }),
    avatarData: bytea("avatar_data"),
    avatarMime: varchar("avatar_mime", { length: 16 }),
    avatarVersion: integer("avatar_version").notNull().default(0),
    createdAt: nowCol("created_at"),
    updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()).$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex("users_username_normalized_key").on(t.usernameNormalized)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    deviceLabel: varchar("device_label", { length: 64 }).notNull(),
    createdAt: nowCol("created_at"),
    lastSeenAt: nowCol("last_seen_at"),
    expiresAt: ts("expires_at").notNull(),
    revokedAt: ts("revoked_at"),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId), index("sessions_expires_at_idx").on(t.expiresAt)],
);

export const rooms = pgTable(
  "rooms",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    code: char("code", { length: 6 }).notNull(),
    name: varchar("name", { length: 48 }).notNull(),
    passwordHash: text("password_hash"),
    maxUsers: integer("max_users").notNull(),
    messageTtlSeconds: integer("message_ttl_seconds"),
    inviteOnly: boolean("invite_only").notNull().default(false),
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    createdAt: nowCol("created_at"),
    updatedAt: ts("updated_at").notNull().$defaultFn(() => new Date()).$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex("rooms_code_key").on(t.code), index("rooms_owner_id_idx").on(t.ownerId)],
);

export const roomMembers = pgTable(
  "room_members",
  {
    roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    joinedAt: nowCol("joined_at"),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.userId] }), index("room_members_user_id_idx").on(t.userId)],
);

export const roomBans = pgTable(
  "room_bans",
  {
    roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    bannedAt: nowCol("banned_at"),
  },
  (t) => [primaryKey({ columns: [t.roomId, t.userId] }), index("room_bans_user_id_idx").on(t.userId)],
);

export const roomInvites = pgTable(
  "room_invites",
  {
    id: uuid("id").primaryKey().$defaultFn(newId),
    roomId: uuid("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
    tokenHash: char("token_hash", { length: 64 }).notNull(),
    createdById: uuid("created_by").notNull().references(() => users.id, { onDelete: "cascade" }),
    maxUses: integer("max_uses"),
    useCount: integer("use_count").notNull().default(0),
    expiresAt: ts("expires_at"),
    revokedAt: ts("revoked_at"),
    createdAt: nowCol("created_at"),
  },
  (t) => [uniqueIndex("room_invites_token_hash_key").on(t.tokenHash), index("room_invites_room_id_idx").on(t.roomId)],
);
