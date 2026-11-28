import { SignJWT, jwtVerify } from "jose";

const ISSUER = "genix-chat";
const AUDIENCE = "genix-v3";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const keyCache = new Map<string, Uint8Array>();
const keyOf = (secret: string) => {
  let key = keyCache.get(secret);
  if (!key) keyCache.set(secret, (key = new TextEncoder().encode(secret)));
  return key;
};

/**
 * V3 session token: subject = user id, `sid` = sessions row id. The token itself is never stored.
 * Same claims and algorithm as the previous Express server (HS256, iss `genix-chat`, aud `genix-v3`).
 */
export async function signSessionToken(secret: string, userId: string, sessionId: string, expiresAt: Date): Promise<string> {
  return new SignJWT({ sid: sessionId })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.max(1, Math.floor(expiresAt.getTime() / 1000)))
    .sign(keyOf(secret));
}

export interface SessionClaims {
  userId: string;
  sessionId: string;
  expiresAt: number;
}

/** Returns the claims, or null if the token is invalid, expired or an old (pre-V3) token. */
export async function verifySessionToken(secret: string, token: unknown): Promise<SessionClaims | null> {
  if (!token || typeof token !== "string" || token.length > 2048) return null;
  try {
    const { payload } = await jwtVerify(token, keyOf(secret), { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"] });
    if (typeof payload.sub !== "string" || !UUID.test(payload.sub)) return null;
    if (typeof payload.sid !== "string" || !UUID.test(payload.sid)) return null;
    if (typeof payload.exp !== "number") return null;
    return { userId: payload.sub, sessionId: payload.sid, expiresAt: payload.exp * 1000 };
  } catch {
    return null;
  }
}
