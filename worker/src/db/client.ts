import { neon, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import type { Config } from "../config";
import * as schema from "./schema";

export type Db = ReturnType<typeof createDb>;

let localConfigured = false;

/**
 * Drizzle over Neon's HTTP driver: every query is one stateless fetch(), which is what Workers
 * want (no TCP pool to keep alive, nothing to close). Multi-statement atomic work uses
 * `db.batch([...])`, which Neon runs as a single transaction in one round trip.
 *
 * With a local PostgreSQL (development / tests) the same driver is pointed at
 * scripts/local-neon-proxy.mjs instead of Neon's endpoint.
 */
export function createDb(config: Config) {
  if (config.localNeonProxy && !localConfigured) {
    const endpoint = config.localNeonProxy;
    neonConfig.fetchEndpoint = () => endpoint;
    localConfigured = true;
  }
  return drizzle(neon(config.databaseUrl), { schema });
}

/** Extracts a PostgreSQL SQLSTATE (e.g. "23505" = unique violation) from a driver or Drizzle error. */
export function pgErrorCode(err: unknown): string | undefined {
  let current = err as { code?: unknown; cause?: unknown } | undefined;
  for (let depth = 0; current && depth < 4; depth++) {
    if (typeof current.code === "string" && /^[0-9A-Z]{5}$/.test(current.code)) return current.code;
    current = current.cause as typeof current;
  }
  return undefined;
}

export const isUniqueViolation = (err: unknown) => pgErrorCode(err) === "23505";

export { schema };
