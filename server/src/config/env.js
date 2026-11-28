import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  ROOM_PASSWORD_PEPPER: z.string().min(32, "ROOM_PASSWORD_PEPPER must be at least 32 characters"),
  CLIENT_ORIGINS: z.string().default("http://localhost:5173"),
  SESSION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  COOKIE_SECURE: z.enum(["true", "false"]).optional(),
  COOKIE_SAMESITE: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim().toLowerCase() : undefined),
    z.enum(["lax", "strict", "none"]).default("lax"),
  ),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  // ---- V3 runtime (all optional; defaults suit the Render Free plan) ----
  /** How long a room's ephemeral messages survive after the last user leaves (refresh / reconnect grace). */
  EMPTY_ROOM_GRACE_MS: z.coerce.number().int().min(0).max(120_000).default(15_000),
  /** Memory safety guard per room (not a product limit): oldest runtime messages are dropped beyond it. */
  MESSAGE_RUNTIME_MAX_PER_ROOM: z.coerce.number().int().min(100).max(100_000).default(5000),
  /** Memory safety guard across all rooms. */
  MESSAGE_RUNTIME_MAX_TOTAL: z.coerce.number().int().min(1000).max(2_000_000).default(50_000),
  /** Maximum simultaneously active room runtimes. */
  RUNTIME_MAX_ROOMS: z.coerce.number().int().min(10).max(1_000_000).default(5000),
  /** Messages sent when a device opens a room; older ones load on demand. */
  SNAPSHOT_MESSAGE_LIMIT: z.coerce.number().int().min(50).max(5000).default(500),
  /** Set to "false" to silence structured security logs. */
  SECURITY_LOG: z.enum(["true", "false"]).default("true"),
});

// Blank variables (common in hosting dashboards) mean "use the default", never 0 or "".
const source = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v === undefined || v.trim() !== ""));
const parsed = schema.safeParse(source);
if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) console.error(`  - ${issue.path.join(".")}: ${issue.message}`);
  process.exit(1);
}

const raw = parsed.data;
const isProduction = raw.NODE_ENV === "production";
const cookieSecure = raw.COOKIE_SECURE ? raw.COOKIE_SECURE === "true" : isProduction;

// Browsers reject SameSite=None cookies that are not Secure, so fail fast instead of issuing
// a session cookie that would silently never be stored.
if (raw.COOKIE_SAMESITE === "none" && !cookieSecure) {
  console.error("Invalid environment configuration:");
  console.error("  - COOKIE_SAMESITE=none requires secure cookies (NODE_ENV=production or COOKIE_SECURE=true)");
  process.exit(1);
}

export const env = Object.freeze({
  nodeEnv: raw.NODE_ENV,
  isProduction,
  isTest: raw.NODE_ENV === "test",
  port: raw.PORT,
  databaseUrl: raw.DATABASE_URL,
  jwtSecret: raw.JWT_SECRET,
  roomPasswordPepper: Buffer.from(raw.ROOM_PASSWORD_PEPPER, "utf8"),
  clientOrigins: raw.CLIENT_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean),
  sessionDays: raw.SESSION_DAYS,
  cookieSecure,
  cookieSameSite: raw.COOKIE_SAMESITE,
  trustProxy: raw.TRUST_PROXY,
  runtime: Object.freeze({
    emptyRoomGraceMs: raw.EMPTY_ROOM_GRACE_MS,
    maxMessagesPerRoom: raw.MESSAGE_RUNTIME_MAX_PER_ROOM,
    maxMessagesTotal: raw.MESSAGE_RUNTIME_MAX_TOTAL,
    maxRooms: raw.RUNTIME_MAX_ROOMS,
    snapshotMessageLimit: raw.SNAPSHOT_MESSAGE_LIMIT,
  }),
  securityLog: raw.SECURITY_LOG === "true",
});
