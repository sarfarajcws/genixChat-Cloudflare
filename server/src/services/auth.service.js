import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma.js";
import { accountThrottle } from "../middleware/bruteForce.js";
import { Errors } from "../utils/errors.js";
import { getDummyUserHash, hashUserPassword, verifyUserPassword } from "../utils/passwords.js";
import { securityEvent } from "../utils/securityLog.js";
import { USER_PUBLIC_SELECT, toSelfUser } from "../utils/userView.js";

export async function signup({ username, password }) {
  const usernameNormalized = username.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { usernameNormalized }, select: { id: true } });
  if (existing) throw Errors.usernameTaken();

  const passwordHash = await hashUserPassword(password);
  try {
    const user = await prisma.user.create({
      data: { username, usernameNormalized, passwordHash },
      select: USER_PUBLIC_SELECT,
    });
    return toSelfUser(user);
  } catch (err) {
    // Concurrent signup with the same name
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw Errors.usernameTaken();
    throw err;
  }
}

const lockMessage = (ms) => {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return `Too many failed attempts for this account. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
};

/**
 * Verifies credentials. Unknown usernames spend the same Argon2 time as wrong passwords, and the
 * per-account lockout applies to any username string, so responses don't reveal which accounts exist.
 */
export async function login({ username, password }) {
  const key = username.toLowerCase();
  const wait = accountThrottle.lockedFor(key);
  if (wait > 0) throw Errors.rateLimited(lockMessage(wait));

  const user = await prisma.user.findUnique({
    where: { usernameNormalized: key },
    select: { ...USER_PUBLIC_SELECT, passwordHash: true },
  });
  const ok = user
    ? await verifyUserPassword(user.passwordHash, password)
    : await verifyUserPassword(await getDummyUserHash(), password).then(() => false);

  if (!ok) {
    accountThrottle.recordFailure(key);
    securityEvent("login_failed", { reason: "invalid_credentials" });
    throw Errors.invalidCredentials();
  }
  accountThrottle.recordSuccess(key);
  const { passwordHash: _omit, ...publicFields } = user;
  return toSelfUser(publicFields);
}
