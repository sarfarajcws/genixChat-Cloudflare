import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from "../config/constants.js";
import { env } from "../config/env.js";
import { Errors } from "../utils/errors.js";
import { securityEvent } from "../utils/securityLog.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Cross-site request protection. Production runs the frontend (Vercel) and API (Render) on
 * different sites with SameSite=None cookies, so cookies alone don't stop cross-site requests.
 * Three independent layers apply to every state-changing request:
 *
 *  1. originCheck   — a present Origin header must be an allowed origin (or our own).
 *  2. requireClientHeader — the request must carry `X-Genix-Client: web`. Browsers only let a page
 *     set a custom header cross-origin after a CORS preflight, which succeeds only for CLIENT_ORIGINS;
 *     HTML forms and no-cors requests can't set it at all.
 *  3. requireJson   — bodies must be application/json (forms can't send it cross-site).
 */
export function originCheck(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get("origin");
  if (!origin) return next(); // non-browser clients; the custom header and cookie still apply
  const self = `${req.protocol}://${req.get("host")}`;
  if (origin === self || env.clientOrigins.includes(origin)) return next();
  securityEvent("origin_rejected", { scope: "http" });
  next(Errors.originNotAllowed());
}

export function requireClientHeader(req, _res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  if (req.get(CLIENT_HEADER) === CLIENT_HEADER_VALUE) return next();
  securityEvent("csrf_header_missing", { scope: "http" });
  next(Errors.csrfRejected());
}

/** Raw image bodies are accepted only on the avatar upload route. */
const RAW_IMAGE_ROUTES = new Set(["PUT /api/profile/avatar"]);

/** Only accept JSON bodies on write requests. HTML forms cannot send application/json cross-site. */
export function requireJson(req, _res, next) {
  if (SAFE_METHODS.has(req.method) || req.method === "DELETE") return next();
  const length = Number(req.get("content-length") ?? 0);
  if (length === 0 && !req.get("transfer-encoding")) return next();
  if (RAW_IMAGE_ROUTES.has(`${req.method} ${req.baseUrl}${req.path}`) && req.is("image/*")) return next();
  if (!req.is("application/json")) return next(Errors.badRequest("Content-Type must be application/json"));
  next();
}
