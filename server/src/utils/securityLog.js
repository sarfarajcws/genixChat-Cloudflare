import { env } from "../config/env.js";

/**
 * Structured security logging with redaction.
 *
 * Security logs are NOT message storage. They must never contain message content, passwords,
 * JWTs, cookie values, invite tokens or other authentication secrets. Only allow-listed,
 * non-sensitive fields are written; everything else is dropped.
 */
const ALLOWED_FIELDS = new Set([
  "userId",
  "sessionId",
  "roomId",
  "targetId",
  "inviteId",
  "action",
  "reason",
  "scope",
  "count",
  "status",
  "code",
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Anything that looks like a JWT, a cookie pair, a long random token or a bearer credential.
const SECRET_PATTERNS = [
  /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g,
  /genix_session=[^;\s]*/gi,
  /\b[A-Za-z0-9_-]{32,}\b/g,
  /bearer\s+\S+/gi,
];

export function redactString(value, max = 200) {
  let s = String(value ?? "");
  for (const re of SECRET_PATTERNS) s = s.replace(re, "[redacted]");
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** Keeps only allow-listed scalar fields. */
export function sanitizeFields(fields = {}) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (!ALLOWED_FIELDS.has(key)) continue;
    if (value === null || ["number", "boolean"].includes(typeof value)) out[key] = value;
    else if (typeof value === "string") out[key] = UUID.test(value) ? value : redactString(value, 80);
  }
  return out;
}

let sink = (line) => console.log(line);
/** Test hook: capture log lines. Returns a restore function. */
export function setLogSink(fn) {
  const previous = sink;
  sink = fn;
  return () => {
    sink = previous;
  };
}

const enabled = () => env.securityLog && !env.isTest;

export function securityEvent(event, fields = {}, { force = false } = {}) {
  if (!force && !enabled()) return;
  sink(JSON.stringify({ at: new Date().toISOString(), level: "security", event, ...sanitizeFields(fields) }));
}

/**
 * Logs an unexpected error WITHOUT the raw Error object (which could carry request data):
 * name, code, a redacted/truncated message and stack frame locations only.
 */
export function logError(context, err, { force = false } = {}) {
  if (!force && env.isTest) return;
  const frames = String(err?.stack ?? "")
    .split("\n")
    .filter((l) => l.trim().startsWith("at "))
    .slice(0, 6)
    .map((l) => redactString(l.trim(), 160));
  sink(
    JSON.stringify({
      at: new Date().toISOString(),
      level: "error",
      context: redactString(context, 60),
      name: redactString(err?.name ?? "Error", 60),
      code: typeof err?.code === "string" || typeof err?.code === "number" ? err.code : undefined,
      message: redactString(err?.message ?? "", 200),
      frames,
    }),
  );
}
