-- Genix Chat V3.0 — additive migration. No existing row is deleted or rewritten.
-- Adds persistent METADATA only (profiles, sessions, room settings, invites).
-- There is still no message table of any kind.

-- Users: profile fields
ALTER TABLE "users" ADD COLUMN "display_name" VARCHAR(32);
ALTER TABLE "users" ADD COLUMN "avatar_preset" VARCHAR(16);
ALTER TABLE "users" ADD COLUMN "avatar_data" BYTEA;
ALTER TABLE "users" ADD COLUMN "avatar_mime" VARCHAR(16);
ALTER TABLE "users" ADD COLUMN "avatar_version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
-- Defence in depth: avatar images are capped at 64 KB.
ALTER TABLE "users" ADD CONSTRAINT "users_avatar_size_check"
  CHECK ("avatar_data" IS NULL OR octet_length("avatar_data") <= 65536);

-- Rooms: settings. Existing rooms keep today's behaviour:
-- message_ttl_seconds NULL = "until everyone leaves", invite_only = false, password kept.
ALTER TABLE "rooms" ALTER COLUMN "password_hash" DROP NOT NULL;
ALTER TABLE "rooms" ADD COLUMN "message_ttl_seconds" INTEGER;
ALTER TABLE "rooms" ADD COLUMN "invite_only" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "rooms" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
-- A room without a password must be invite-only.
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_join_method_check"
  CHECK ("invite_only" OR "password_hash" IS NOT NULL);
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_message_ttl_check"
  CHECK ("message_ttl_seconds" IS NULL OR "message_ttl_seconds" BETWEEN 60 AND 604800);

-- Sessions (one row per signed-in device). V2 tokens carry no session id and are rejected.
CREATE TABLE "sessions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "device_label" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sessions_user_id_idx" ON "sessions"("user_id");
CREATE INDEX "sessions_expires_at_idx" ON "sessions"("expires_at");
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Room invites (only the SHA-256 hash of the token is stored).
CREATE TABLE "room_invites" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "created_by" UUID NOT NULL,
    "max_uses" INTEGER,
    "use_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "room_invites_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "room_invites_uses_check" CHECK ("max_uses" IS NULL OR "max_uses" >= 1),
    CONSTRAINT "room_invites_use_count_check" CHECK ("use_count" >= 0)
);
CREATE UNIQUE INDEX "room_invites_token_hash_key" ON "room_invites"("token_hash");
CREATE INDEX "room_invites_room_id_idx" ON "room_invites"("room_id");
ALTER TABLE "room_invites" ADD CONSTRAINT "room_invites_room_id_fkey"
  FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "room_invites" ADD CONSTRAINT "room_invites_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
