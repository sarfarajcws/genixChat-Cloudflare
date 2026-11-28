import { z } from "zod";
import type { Env } from "./types";

const schema = z.object({
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  ROOM_PASSWORD_PEPPER: z.string().min(32, "ROOM_PASSWORD_PEPPER must be at least 32 characters"),
  CLIENT_ORIGINS: z.string().default("http://localhost:5173"),
  SESSION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  COOKIE_SECURE: z.enum(["true", "false"]).optional(),
  COOKIE_SAMESITE: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? v.trim().toLowerCase() : undefined),
    z.enum(["lax", "strict", "none"]).default("none"),
  ),
  /** "production" enables HSTS and the Secure cookie default. Anything else is treated as development. */
  ENVIRONMENT: z.enum(["development", "production", "test"]).default("production"),
  EMPTY_ROOM_GRACE_MS: z.coerce.number().int().min(0).max(120_000).default(15_000),
  MESSAGE_RUNTIME_MAX_PER_ROOM: z.coerce.number().int().min(100).max(100_000).default(5000),
  MESSAGE_RUNTIME_MAX_TOTAL: z.coerce.number().int().min(1000).max(2_000_000).default(12_000),
  RUNTIME_MAX_ROOMS: z.coerce.number().int().min(10).max(1_000_000).default(5000),
  SNAPSHOT_MESSAGE_LIMIT: z.coerce.number().int().min(50).max(5000).default(500),
  SECURITY_LOG: z.enum(["true", "false"]).default("true"),
  /** Tests only: "off" disables HTTP rate limiting (only honoured when ENVIRONMENT=test). */
  RATE_LIMITS: z.enum(["on", "off"]).default("on"),
  /** Local development only: Neon HTTP endpoint for a plain PostgreSQL (see scripts/local-neon-proxy.mjs). */
  LOCAL_NEON_PROXY: z.string().optional(),
});

export interface Config {
  databaseUrl: string;
  jwtSecret: string;
  roomPasswordPepper: string;
  clientOrigins: string[];
  sessionDays: number;
  cookieSecure: boolean;
  cookieSameSite: "lax" | "strict" | "none";
  isProduction: boolean;
  isTest: boolean;
  securityLog: boolean;
  rateLimitsEnabled: boolean;
  localNeonProxy: string | null;
  runtime: {
    emptyRoomGraceMs: number;
    maxMessagesPerRoom: number;
    maxMessagesTotal: number;
    maxRooms: number;
    snapshotMessageLimit: number;
  };
}

const cache = new WeakMap<object, Config>();

/** Validates the Worker bindings once per isolate. Blank values mean "use the default". */
export function getConfig(env: Env): Config {
  const hit = cache.get(env);
  if (hit) return hit;

  const source = Object.fromEntries(
    Object.entries(env as unknown as Record<string, unknown>).filter(([, v]) => typeof v === "string" && v.trim() !== ""),
  );
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment configuration: ${problems}`);
  }
  const raw = parsed.data;
  const isProduction = raw.ENVIRONMENT === "production";
  const cookieSecure = raw.COOKIE_SECURE ? raw.COOKIE_SECURE === "true" : isProduction;
  if (isProduction && /YOUR-APP/i.test(raw.CLIENT_ORIGINS)) {
    throw new Error("Invalid environment configuration: set CLIENT_ORIGINS in wrangler.jsonc to your real frontend URL");
  }
  if (raw.COOKIE_SAMESITE === "none" && !cookieSecure) {
    throw new Error("Invalid environment configuration: COOKIE_SAMESITE=none requires secure cookies");
  }

  const config: Config = {
    databaseUrl: raw.DATABASE_URL,
    jwtSecret: raw.JWT_SECRET,
    roomPasswordPepper: raw.ROOM_PASSWORD_PEPPER,
    clientOrigins: raw.CLIENT_ORIGINS.split(",").map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean),
    sessionDays: raw.SESSION_DAYS,
    cookieSecure,
    cookieSameSite: raw.COOKIE_SAMESITE,
    isProduction,
    isTest: raw.ENVIRONMENT === "test",
    securityLog: raw.SECURITY_LOG === "true",
    rateLimitsEnabled: !(raw.ENVIRONMENT === "test" && raw.RATE_LIMITS === "off"),
    localNeonProxy: raw.LOCAL_NEON_PROXY ?? null,
    runtime: {
      emptyRoomGraceMs: raw.EMPTY_ROOM_GRACE_MS,
      maxMessagesPerRoom: raw.MESSAGE_RUNTIME_MAX_PER_ROOM,
      maxMessagesTotal: raw.MESSAGE_RUNTIME_MAX_TOTAL,
      maxRooms: raw.RUNTIME_MAX_ROOMS,
      snapshotMessageLimit: raw.SNAPSHOT_MESSAGE_LIMIT,
    },
  };
  cache.set(env, config);
  return config;
}
