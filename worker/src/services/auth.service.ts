import { eq } from "drizzle-orm";
import type { Deps } from "../deps";
import { isUniqueViolation } from "../db/client";
import { users } from "../db/schema";
import { Errors } from "../errors";
import { USER_PUBLIC_COLUMNS, toSelfUser } from "../lib/userView";
import { securityEvent } from "../securityLog";

export async function signup(deps: Deps, { username, password }: { username: string; password: string }) {
  const usernameNormalized = username.toLowerCase();
  const existing = await deps.db.select({ id: users.id }).from(users).where(eq(users.usernameNormalized, usernameNormalized)).limit(1);
  if (existing.length) throw Errors.usernameTaken();

  const passwordHash = await deps.passwords.hash("user", password);
  try {
    const [user] = await deps.db.insert(users).values({ username, usernameNormalized, passwordHash }).returning(USER_PUBLIC_COLUMNS);
    return toSelfUser(user);
  } catch (err) {
    // Concurrent signup with the same name
    if (isUniqueViolation(err)) throw Errors.usernameTaken();
    throw err;
  }
}

/**
 * Verifies credentials and returns the user, or null. Unknown usernames spend the same Argon2 time
 * as wrong passwords, so timing doesn't reveal which accounts exist. Lockouts and rate limits are
 * applied by the caller (routes/auth.ts) through the Guard.
 */
export async function verifyCredentials(deps: Deps, { username, password }: { username: string; password: string }) {
  const key = username.toLowerCase();
  const [user] = await deps.db
    .select({ ...USER_PUBLIC_COLUMNS, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.usernameNormalized, key))
    .limit(1);
  const ok = user ? await deps.passwords.verify("user", user.passwordHash, password) : await deps.passwords.verifyDummy(password);
  if (!ok || !user) {
    securityEvent("login_failed", { reason: "invalid_credentials" });
    return null;
  }
  const { passwordHash: _omit, ...publicFields } = user;
  return toSelfUser(publicFields);
}
