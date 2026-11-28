import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { CLIENT_HEADER } from "./config/constants.js";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { originCheck, requireClientHeader, requireJson } from "./middleware/originCheck.js";
import { apiLimiter } from "./middleware/rateLimits.js";
import { inviteRouter, profileRouter, sessionRouter, userRouter } from "./routes/account.routes.js";
import { authRouter } from "./routes/auth.routes.js";
import { roomRouter } from "./routes/room.routes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientDist = path.resolve(__dirname, "../../client/dist");

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  if (env.trustProxy) app.set("trust proxy", env.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          connectSrc: ["'self'", "ws:", "wss:"],
          imgSrc: ["'self'", "data:", "blob:"],
          styleSrc: ["'self'"],
          fontSrc: ["'self'"],
          manifestSrc: ["'self'"],
          workerSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          // Only behind HTTPS; on plain-http localhost it would break same-origin assets.
          upgradeInsecureRequests: env.isProduction ? [] : null,
        },
      },
      referrerPolicy: { policy: "no-referrer" },
      strictTransportSecurity: env.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    }),
  );
  app.use((_req, res, next) => {
    res.set("Permissions-Policy", "camera=(self), microphone=(), geolocation=(), payment=(), usb=()");
    next();
  });
  app.use(
    "/api",
    cors({
      origin: env.clientOrigins,
      credentials: true,
      allowedHeaders: ["Content-Type", CLIENT_HEADER],
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      maxAge: 600,
    }),
  );
  app.use("/api", apiLimiter);
  app.use(express.json({ limit: "16kb" }));
  app.use(cookieParser());
  app.use("/api", originCheck, requireClientHeader, requireJson);

  // Nothing about chats, sessions or accounts is cacheable (avatar images opt back in, privately).
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  app.get("/api/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/auth", authRouter);
  app.use("/api/sessions", sessionRouter);
  app.use("/api/profile", profileRouter);
  app.use("/api/users", userRouter);
  app.use("/api/rooms", roomRouter);
  app.use("/api/invites", inviteRouter);
  app.use("/api", notFoundHandler);

  // Production (single origin): serve the built React app. The service worker and manifest must
  // never be cached long-term, or clients would miss updates.
  if (existsSync(clientDist)) {
    app.get(["/sw.js", "/manifest.webmanifest"], (req, res) => {
      res.set("Cache-Control", "no-cache");
      res.sendFile(path.join(clientDist, req.path));
    });
    app.use(express.static(clientDist, { index: false, maxAge: "1y", immutable: true }));
    app.get(/^(?!\/api|\/socket\.io).*/, (_req, res) => {
      res.set("Cache-Control", "no-cache");
      res.sendFile(path.join(clientDist, "index.html"));
    });
  }

  app.use(errorHandler);
  return app;
}
