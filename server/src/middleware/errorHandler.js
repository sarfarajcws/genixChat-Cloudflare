import { AppError } from "../utils/errors.js";
import { logError } from "../utils/securityLog.js";

export function notFoundHandler(_req, res) {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Not found" } });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
  }
  if (err?.type === "entity.parse.failed") {
    return res.status(400).json({ error: { code: "BAD_REQUEST", message: "Malformed JSON body" } });
  }
  if (err?.type === "entity.too.large") {
    return res.status(413).json({ error: { code: "PAYLOAD_TOO_LARGE", message: "Request body too large" } });
  }
  // Never log the raw error object or request data; never send internals to the client.
  logError(`${req.method} ${req.baseUrl ?? ""}`, err);
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong on our side. Try again." } });
}
