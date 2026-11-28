import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { SESSION_COOKIE } from "../constants";
import type { AppEnv } from "../context";
import type { HubAuth } from "../do/HubDO";
import { logError, securityEvent } from "../securityLog";
import { resolveSession } from "../services/session.service";

/**
 * /socket.io — WebSocket upgrade for realtime. This Worker authenticates the HTTP-only session
 * cookie against the sessions table, then hands the connection to the Hub Durable Object together
 * with the verified identity (header x-genix-auth, set here only, never taken from the client).
 */
export const socketRoute = new Hono<AppEnv>();

socketRoute.all("/*", async (c) => {
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
    // Only the WebSocket transport exists; the client is configured accordingly.
    return c.json({ code: 0, message: "Transport unknown" }, 400);
  }

  // WebSocket upgrades bypass CORS, so the Origin is checked explicitly.
  const origin = c.req.header("origin");
  if (origin && origin !== new URL(c.req.url).origin && !c.var.cfg.clientOrigins.includes(origin)) {
    securityEvent("socket_origin_rejected", {});
    return c.json({ code: 4, message: "Forbidden" }, 403);
  }

  let auth: HubAuth = { ok: false };
  try {
    const resolved = await resolveSession(c.var.deps, getCookie(c, SESSION_COOKIE));
    if (resolved) {
      auth = {
        ok: true,
        user: { id: resolved.user.id, username: resolved.user.username, displayName: resolved.user.displayName ?? null },
        sessionId: resolved.session.id,
        expiresAt: resolved.session.expiresAt,
      };
    }
  } catch (err) {
    // A database hiccup must not look like "you are logged out": fail the upgrade so the client retries.
    logError("socket auth", err);
    return c.json({ code: 0, message: "Service unavailable" }, 503);
  }

  const request = new Request(c.req.raw);
  for (const name of [...request.headers.keys()]) if (name.startsWith("x-genix-")) request.headers.delete(name);
  request.headers.set("x-genix-auth", JSON.stringify(auth));
  const hub = c.env.HUB.get(c.env.HUB.idFromName("global"));
  const res = await hub.fetch(request);
  // The Hub's 101 response has immutable headers; the global header middleware must be able to
  // add to it, so hand back a fresh Response that carries the same WebSocket.
  if (res.status === 101 && res.webSocket) return new Response(null, { status: 101, webSocket: res.webSocket });
  return res;
});
