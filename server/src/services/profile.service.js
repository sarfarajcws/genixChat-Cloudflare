import { prisma } from "../lib/prisma.js";
import { validateAvatar } from "../utils/avatarImage.js";
import { Errors } from "../utils/errors.js";
import { USER_PUBLIC_SELECT, toPublicUser, toSelfUser } from "../utils/userView.js";

/** True when both users currently share at least one room (or are the same user). */
export async function canSeeUser(viewerId, targetId) {
  if (viewerId === targetId) return true;
  const rows = await prisma.$queryRaw`
    SELECT 1 FROM room_members a JOIN room_members b ON a.room_id = b.room_id
    WHERE a.user_id = ${viewerId}::uuid AND b.user_id = ${targetId}::uuid LIMIT 1`;
  return rows.length > 0;
}

export async function getPublicProfile(viewerId, targetId) {
  if (!(await canSeeUser(viewerId, targetId))) throw Errors.userNotFound();
  const user = await prisma.user.findUnique({ where: { id: targetId }, select: USER_PUBLIC_SELECT });
  if (!user) throw Errors.userNotFound();
  return toPublicUser(user);
}

export async function updateProfile(userId, { displayName, avatarPreset }) {
  const data = {};
  if (displayName !== undefined) data.displayName = displayName;
  if (avatarPreset !== undefined) data.avatarPreset = avatarPreset;
  const user = await prisma.user.update({ where: { id: userId }, data, select: USER_PUBLIC_SELECT });
  return toSelfUser(user);
}

/** Stores a validated avatar image (<= 64 KB) in PostgreSQL. Never touches the filesystem. */
export async function setAvatarImage(userId, buffer, declaredType) {
  const { error, info } = validateAvatar(buffer, declaredType);
  if (error === "too_large") throw Errors.avatarTooLarge();
  if (error) throw Errors.avatarInvalid(error);
  const user = await prisma.user.update({
    where: { id: userId },
    data: { avatarData: buffer, avatarMime: info.mime, avatarVersion: { increment: 1 } },
    select: USER_PUBLIC_SELECT,
  });
  return toSelfUser(user);
}

export async function removeAvatarImage(userId) {
  const user = await prisma.user.update({
    where: { id: userId },
    data: { avatarData: null, avatarMime: null, avatarVersion: { increment: 1 } },
    select: USER_PUBLIC_SELECT,
  });
  return toSelfUser(user);
}

export async function getAvatarImage(viewerId, targetId) {
  if (!(await canSeeUser(viewerId, targetId))) throw Errors.userNotFound();
  const user = await prisma.user.findUnique({
    where: { id: targetId },
    select: { avatarData: true, avatarMime: true, avatarVersion: true },
  });
  if (!user?.avatarData || !user.avatarMime) throw Errors.userNotFound();
  return { data: Buffer.from(user.avatarData), mime: user.avatarMime, version: user.avatarVersion };
}
