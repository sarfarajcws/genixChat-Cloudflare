/** Columns safe to load for displaying a user. Never includes password hashes or avatar bytes. */
export const USER_PUBLIC_SELECT = Object.freeze({
  id: true,
  username: true,
  displayName: true,
  avatarPreset: true,
  avatarMime: true,
  avatarVersion: true,
  createdAt: true,
});

export function avatarOf(user) {
  if (user.avatarMime) return { kind: "image", version: user.avatarVersion };
  if (user.avatarPreset) return { kind: "preset", preset: user.avatarPreset };
  return { kind: "generated" };
}

/** Month precision is enough for "member since"; exact signup time isn't shared with others. */
const monthOf = (date) => new Date(date).toISOString().slice(0, 7);

/** What other users may see. */
export function toPublicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName ?? null,
    avatar: avatarOf(user),
    memberSince: monthOf(user.createdAt),
  };
}

/** What the signed-in user sees about themselves. */
export function toSelfUser(user) {
  return { ...toPublicUser(user), createdAt: user.createdAt };
}
