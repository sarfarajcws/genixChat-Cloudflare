import { createHash, randomBytes } from "node:crypto";

/** 32 cryptographically random bytes, base64url encoded (43 characters). */
export const generateInviteToken = () => randomBytes(32).toString("base64url");

/** Only this hash is stored; the raw token lives only in the invite URL. */
export const hashToken = (token) => createHash("sha256").update(token, "utf8").digest("hex");
