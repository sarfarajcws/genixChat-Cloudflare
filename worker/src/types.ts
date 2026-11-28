import type { GuardDO } from "./do/GuardDO";
import type { HasherDO } from "./do/HasherDO";
import type { HubDO } from "./do/HubDO";

/** Worker bindings: Durable Objects, plain variables and secrets (see wrangler.jsonc / README). */
export interface Env {
  HUB: DurableObjectNamespace<HubDO>;
  HASHER: DurableObjectNamespace<HasherDO>;
  GUARD: DurableObjectNamespace<GuardDO>;

  // secrets
  DATABASE_URL: string;
  JWT_SECRET: string;
  ROOM_PASSWORD_PEPPER: string;

  // variables (all optional strings; see src/config.ts for defaults)
  CLIENT_ORIGINS?: string;
  SESSION_DAYS?: string;
  COOKIE_SECURE?: string;
  COOKIE_SAMESITE?: string;
  ENVIRONMENT?: string;
  EMPTY_ROOM_GRACE_MS?: string;
  MESSAGE_RUNTIME_MAX_PER_ROOM?: string;
  MESSAGE_RUNTIME_MAX_TOTAL?: string;
  RUNTIME_MAX_ROOMS?: string;
  SNAPSHOT_MESSAGE_LIMIT?: string;
  SECURITY_LOG?: string;
  LOCAL_NEON_PROXY?: string;
  RATE_LIMITS?: string;
}
