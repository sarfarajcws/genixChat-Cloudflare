import { users } from "../db/schema";

/** Columns safe to load for displaying a user. Never includes password hashes or avatar bytes. */
export const USER_PUBLIC_COLUMNS = {
  id: users.id,
  username: users.username,
  displayName: users.displayName,
  avatarPreset: users.avatarPreset,
  avatarMime: users.avatarMime,
  avatarVersion: users.avatarVersion,
  createdAt: users.createdAt,
};

export interface PublicUserRow {
  id: string;
  username: string;
  displayName: string | null;
  avatarPreset: string | null;
  avatarMime: string | null;
  avatarVersion: number;
  createdAt: Date;
}

export type Avatar = { kind: "image"; version: number } | { kind: "preset"; preset: string } | { kind: "generated" };

export function avatarOf(user: Pick<PublicUserRow, "avatarMime" | "avatarVersion" | "avatarPreset">): Avatar {
  if (user.avatarMime) return { kind: "image", version: user.avatarVersion };
  if (user.avatarPreset) return { kind: "preset", preset: user.avatarPreset };
  return { kind: "generated" };
}

/** Month precision is enough for "member since"; exact signup time isn't shared with others. */
const monthOf = (date: Date) => new Date(date).toISOString().slice(0, 7);

/** What other users may see. */
export function toPublicUser(user: PublicUserRow) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName ?? null,
    avatar: avatarOf(user),
    memberSince: monthOf(user.createdAt),
  };
}

/** What the signed-in user sees about themselves. */
export function toSelfUser(user: PublicUserRow) {
  return { ...toPublicUser(user), createdAt: user.createdAt };
}
