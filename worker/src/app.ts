import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from "./constants";
import { getConfig } from "./config";
import type { AppEnv } from "./context";
import { createDb } from "./db/client";
import { AppError, Errors } from "./errors";
import { GuardClient } from "./guard";
import { SlidingWindowLimiter } from "./lib/rateLimiter";
import { clientIp } from "./middleware/limits";
import { Passwords } from "./password/client";
import { HubClient } from "./realtime/hubClient";
import { accountRoutes } from "./routes/account";
import { authRoutes } from "./routes/auth";
import { roomRoutes } from "./routes/rooms";
import { socketRoute } from "./routes/socket";
import { logError, securityEvent, configureSecurityLog } from "./securityLog";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const apiLimiter = new SlidingWindowLimiter();

export function createApp() {
  const app = new Hono<AppEnv>();

  // ---- per-request wiring (cheap: no connections are opened until a query runs) ----
  app.use("*", async (c, next) => {
    const cfg = getConfig(c.env);
    configureSecurityLog({ enabled: cfg.securityLog });
    c.set("cfg", cfg);
    c.set("deps", {
      cfg,
      db: createDb(cfg),
      passwords: new Passwords(c.env.HASHER),
      waitUntil: (p) => c.executionCtx.waitUntil(p),
    });
    c.set("guard", new GuardClient(c.env.GUARD, cfg.rateLimitsEnabled));
    c.set("hub", new HubClient(c.env.HUB));
    await next();
  });

  app.use(
    "*",
    secureHeaders({
      overwrite: false, // routes (avatar images) may set a stricter CSP of their own
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
      referrerPolicy: "no-referrer",
      strictTransportSecurity: "max-age=31536000; includeSubDomains",
      permissionsPolicy: { camera: ["self"], microphone: [], geolocation: [], payment: [], usb: [] },
      crossOriginResourcePolicy: false,
    }),
  );

  app.use("/api/*", (c, next) =>
    cors({
      origin: (origin) => (c.var.cfg.clientOrigins.includes(origin) ? origin : null),
      credentials: true,
      allowHeaders: ["Content-Type", CLIENT_HEADER],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      maxAge: 600,
    })(c, next),
  );

  // Broad per-IP ceiling. Best effort only: this counter lives in one isolate's memory.
  app.use("/api/*", async (c, next) => {
    if (c.var.cfg.rateLimitsEnabled && !apiLimiter.hit(`ip:${clientIp(c)}`, 300, 60_000)) {
      throw Errors.rateLimited("Too many requests. Slow down and try again shortly.");
    }
    await next();
  });

  // ---- cross-site request protection (see server/ docs): Origin, custom header, JSON bodies ----
  app.use("/api/*", async (c, next) => {
    const method = c.req.method;
    if (!SAFE_METHODS.has(method)) {
      const origin = c.req.header("origin");
      if (origin && origin !== new URL(c.req.url).origin && !c.var.cfg.clientOrigins.includes(origin)) {
        securityEvent("origin_rejected", { scope: "http" });
        throw Errors.originNotAllowed();
      }
      if (c.req.header(CLIENT_HEADER) !== CLIENT_HEADER_VALUE) {
        securityEvent("csrf_header_missing", { scope: "http" });
        throw Errors.csrfRejected();
      }
      if (method !== "DELETE") {
        const length = Number(c.req.header("content-length") ?? 0);
        const hasBody = length > 0 || c.req.header("transfer-encoding");
        const type = (c.req.header("content-type") ?? "").toLowerCase();
        const rawImage = method === "PUT" && new URL(c.req.url).pathname === "/api/profile/avatar" && type.startsWith("image/");
        if (hasBody && !rawImage && !type.startsWith("application/json")) throw Errors.badRequest("Content-Type must be application/json");
      }
    }
    // Nothing about chats, sessions or accounts is cacheable (avatar images opt back in, privately).
    c.header("Cache-Control", "no-store");
    await next();
  });

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.route("/api/auth", authRoutes);
  app.route("/api/sessions", accountRoutes.sessions);
  app.route("/api/profile", accountRoutes.profile);
  app.route("/api/users", accountRoutes.users);
  app.route("/api/rooms", roomRoutes);
  app.route("/api/invites", accountRoutes.invites);
  app.all("/api/*", (c) => c.json({ error: { code: "NOT_FOUND", message: "Not found" } }, 404));

  app.route("/socket.io", socketRoute);

  app.notFound((c) => c.json({ error: { code: "NOT_FOUND", message: "Not found" } }, 404));

  app.onError((err, c) => {
    if (err instanceof AppError) {
      return c.json({ error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } }, err.status as 400);
    }
    // Never log the raw error object or request data; never send internals to the client.
    logError(`${c.req.method} ${new URL(c.req.url).pathname}`, err);
    return c.json({ error: { code: "INTERNAL", message: "Something went wrong on our side. Try again." } }, 500);
  });

  return app;
}
