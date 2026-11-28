import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { z } from "zod";
import type { Config } from "./config";
import { SESSION_COOKIE } from "./constants";
import type { Deps } from "./deps";
import { AppError, Errors } from "./errors";
import type { GuardClient } from "./guard";
import type { PublicUserRow } from "./lib/userView";
import type { HubClient } from "./realtime/hubClient";
import { resolveSession } from "./services/session.service";
import type { Env } from "./types";
import { parseOrThrow } from "./validation/validate";

export interface AppEnv {
  Bindings: Env;
  Variables: {
    cfg: Config;
    deps: Deps;
    guard: GuardClient;
    hub: HubClient;
    user: PublicUserRow;
    session: { id: string; expiresAt: number };
  };
}

export type AppContext = Context<AppEnv>;

/** Resolves the session cookie to the current user; throws 401 when absent or invalid. */
export async function requireAuth(c: AppContext, next: () => Promise<void>) {
  const token = getCookie(c, SESSION_COOKIE);
  const resolved = await resolveSession(c.var.deps, token);
  if (!resolved) throw Errors.unauthorized(token ? "Your session has ended. Log in again." : undefined);
  c.set("user", resolved.user);
  c.set("session", resolved.session);
  await next();
}

const MAX_JSON_BYTES = 16 * 1024;

/** Reads a small JSON body ({} when empty). Oversized or malformed bodies are rejected. */
export async function readJson(c: AppContext): Promise<unknown> {
  const length = Number(c.req.header("content-length") ?? 0);
  if (length > MAX_JSON_BYTES) throw new AppError(413, "PAYLOAD_TOO_LARGE", "Request body too large");
  const text = await c.req.text();
  if (text.length > MAX_JSON_BYTES) throw new AppError(413, "PAYLOAD_TOO_LARGE", "Request body too large");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw Errors.badRequest("Malformed JSON body");
  }
}

export async function validBody<S extends z.ZodType>(c: AppContext, schema: S): Promise<z.output<S>> {
  return parseOrThrow(schema, await readJson(c));
}

export const validParams = <S extends z.ZodType>(c: AppContext, schema: S): z.output<S> => parseOrThrow(schema, c.req.param());

// ---- session cookie ----

const cookieOptions = (cfg: Config) =>
  ({
    httpOnly: true,
    secure: cfg.cookieSecure,
    sameSite: cfg.cookieSameSite,
    path: "/",
  }) as const;

export function setSessionCookie(c: AppContext, token: string) {
  setCookie(c, SESSION_COOKIE, token, { ...cookieOptions(c.var.cfg), maxAge: c.var.cfg.sessionDays * 24 * 60 * 60 });
}

export function clearSessionCookie(c: AppContext) {
  deleteCookie(c, SESSION_COOKIE, cookieOptions(c.var.cfg));
}
