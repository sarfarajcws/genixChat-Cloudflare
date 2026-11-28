import { z } from "zod";
import { AVATAR_PRESETS, LIMITS, MESSAGE_TTL } from "../config/constants.js";

export const usernameSchema = z
  .string({ error: "Username is required" })
  .trim()
  .min(3, "Username must be at least 3 characters")
  .max(24, "Username must be at most 24 characters")
  .regex(/^[A-Za-z0-9_]+$/, "Use only letters, numbers and underscores");

export const userPasswordSchema = z
  .string({ error: "Password is required" })
  .min(8, "Password must be at least 8 characters")
  .max(128, "Password must be at most 128 characters");

export const signupSchema = z
  .object({
    username: usernameSchema,
    password: userPasswordSchema,
    confirmPassword: z.string({ error: "Confirm your password" }),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords don't match",
  });

export const loginSchema = z.object({
  username: z.string({ error: "Username is required" }).trim().min(1, "Username is required").max(24),
  password: z.string({ error: "Password is required" }).min(1, "Password is required").max(128),
});

// ---- Profile ----

// Control characters, zero-width and bidirectional-override characters (used for name spoofing).
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARS = /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁠-⁩﻿]/;

export const displayNameSchema = z
  .string({ error: "Display name must be text" })
  .transform((s) => s.replace(/\s+/g, " ").trim())
  .refine((s) => !UNSAFE_NAME_CHARS.test(s), "Display name contains characters that aren't allowed")
  .refine((s) => s.length <= LIMITS.DISPLAY_NAME_MAX, `Display name must be at most ${LIMITS.DISPLAY_NAME_MAX} characters`)
  .transform((s) => (s === "" ? null : s));

export const profileUpdateSchema = z
  .object({
    displayName: z.union([z.null(), displayNameSchema]).optional(),
    avatarPreset: z.union([z.null(), z.enum(AVATAR_PRESETS, { error: "Pick one of the preset avatars" })]).optional(),
  })
  .refine((d) => d.displayName !== undefined || d.avatarPreset !== undefined, "Nothing to update");

export const userParamsSchema = z.object({ userId: z.uuid("Invalid user") });
export const sessionParamsSchema = z.object({ id: z.uuid("Invalid session") });

// ---- Rooms ----

export const roomCodeSchema = z
  .string({ error: "Room ID is required" })
  .regex(/^\d{6}$/, "Room ID must be exactly 6 digits");

export const roomPasswordSchema = z
  .string({ error: "Room password is required" })
  .regex(/^\d{6}$/, "Room password must be exactly 6 digits");

export const roomNameSchema = z
  .string({ error: "Room name is required" })
  .trim()
  .min(1, "Room name is required")
  .max(LIMITS.ROOM_NAME_MAX, `Room name must be at most ${LIMITS.ROOM_NAME_MAX} characters`);

export const maxUsersSchema = z.coerce
  .number({ error: "Maximum users is required" })
  .int("Maximum users must be a whole number")
  .min(LIMITS.ROOM_MIN_USERS, `A room needs space for at least ${LIMITS.ROOM_MIN_USERS} people`)
  .max(LIMITS.ROOM_CAPACITY_TECHNICAL_MAX, "That number is too large");

/** null = until everyone leaves; otherwise seconds within [1 minute, 7 days]. */
export const messageTtlSchema = z.union([
  z.null(),
  z
    .number({ error: "Choose a message lifetime" })
    .int("Message lifetime must be a whole number of seconds")
    .min(MESSAGE_TTL.MIN_S, "Message lifetime must be at least 1 minute")
    .max(MESSAGE_TTL.MAX_S, "Message lifetime can be at most 7 days"),
]);

export const createRoomSchema = z
  .object({
    name: roomNameSchema,
    maxUsers: maxUsersSchema,
    password: roomPasswordSchema.optional(),
    inviteOnly: z.boolean().optional().default(false),
    messageTtlSeconds: messageTtlSchema.optional().default(null),
  })
  .refine((d) => d.inviteOnly || d.password !== undefined, {
    path: ["password"],
    message: "Room password is required",
  });

export const roomSettingsSchema = z
  .object({
    name: roomNameSchema.optional(),
    maxUsers: maxUsersSchema.optional(),
    messageTtlSeconds: messageTtlSchema.optional(),
    inviteOnly: z.boolean().optional(),
    password: roomPasswordSchema.optional(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), "Nothing to update");

export const joinRoomSchema = z.object({ code: roomCodeSchema, password: roomPasswordSchema });

export const roomParamsSchema = z.object({ code: roomCodeSchema });
export const memberParamsSchema = z.object({ code: roomCodeSchema, userId: z.uuid("Invalid user") });

// ---- Invites ----

export const inviteCreateSchema = z.object({
  maxUses: z
    .union([z.null(), z.number().int("Uses must be a whole number").min(1, "At least 1 use").max(LIMITS.INVITE_MAX_USES)])
    .optional()
    .default(null),
  expiresInSeconds: z
    .union([
      z.null(),
      z
        .number()
        .int()
        .min(LIMITS.INVITE_MIN_LIFETIME_S, "Invites must last at least 1 minute")
        .max(LIMITS.INVITE_MAX_LIFETIME_S, "Invites can last at most 30 days"),
    ])
    .optional()
    .default(null),
});

/** 32 random bytes, base64url = 43 characters. */
export const inviteTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, "Invalid invite");
export const inviteTokenParamsSchema = z.object({ token: inviteTokenSchema });
export const inviteParamsSchema = z.object({ code: roomCodeSchema, inviteId: z.uuid("Invalid invite") });

// ---- Socket payloads ----
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const messageIdSchema = z.uuid("Invalid message");
const messageTextSchema = z.string().max(LIMITS.MESSAGE_MAX_LENGTH * 2);

export const socketRoomRefSchema = z.object({ code: roomCodeSchema });
export const socketMessageSchema = z.object({
  code: roomCodeSchema,
  text: messageTextSchema,
  clientId: z.string().max(64).optional(),
  replyToId: messageIdSchema.optional(),
});
export const socketEditSchema = z.object({ code: roomCodeSchema, messageId: messageIdSchema, text: messageTextSchema });
export const socketMessageRefSchema = z.object({ code: roomCodeSchema, messageId: messageIdSchema });
export const socketReactionSchema = z.object({
  code: roomCodeSchema,
  messageId: messageIdSchema,
  emoji: z
    .string()
    .min(1)
    .max(16)
    .regex(/^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|‍|️|⃣)+$/u, "Invalid reaction")
    .refine((s) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(s), "Invalid reaction")
    .refine((s) => [...graphemes.segment(s)].length === 1, "React with a single emoji"),
});
export const socketSearchSchema = z.object({
  code: roomCodeSchema,
  query: z.string().trim().min(1, "Type something to search").max(LIMITS.SEARCH_QUERY_MAX),
});
export const socketHistorySchema = z.object({
  code: roomCodeSchema,
  beforeId: messageIdSchema,
  limit: z.number().int().min(1).max(LIMITS.HISTORY_PAGE_MAX).optional(),
});
export const socketTypingSchema = z.object({ code: roomCodeSchema, isTyping: z.boolean() });
export const socketPresenceSchema = z.object({ away: z.boolean() });
