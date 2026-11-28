import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

const ISSUER = "genix-chat";
const AUDIENCE = "genix-v3";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * V3 session token: subject = user id, `sid` = sessions row id. The token itself is never stored.
 * V2 tokens (no `sid`, no audience) are rejected, which signs every V2 session out once.
 */
export function signSessionToken(userId, sessionId, expiresAt) {
  const seconds = Math.max(1, Math.floor((expiresAt.getTime() - Date.now()) / 1000));
  return jwt.sign({ sid: sessionId }, env.jwtSecret, {
    subject: userId,
    issuer: ISSUER,
    audience: AUDIENCE,
    algorithm: "HS256",
    expiresIn: seconds,
  });
}

/** Returns { userId, sessionId, expiresAt } or null if the token is invalid, expired or pre-V3. */
export function verifySessionToken(token) {
  if (!token || typeof token !== "string" || token.length > 2048) return null;
  try {
    const payload = jwt.verify(token, env.jwtSecret, { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"] });
    if (typeof payload.sub !== "string" || !UUID.test(payload.sub)) return null;
    if (typeof payload.sid !== "string" || !UUID.test(payload.sid)) return null;
    return { userId: payload.sub, sessionId: payload.sid, expiresAt: payload.exp * 1000 };
  } catch {
    return null;
  }
}
