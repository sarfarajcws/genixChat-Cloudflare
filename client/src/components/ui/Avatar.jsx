import { memo, useState } from "react";
import { avatarUrl } from "../../api/profile.js";
import { AVATAR_PRESETS } from "../../lib/constants.js";
import { initials, tintFor } from "../../utils/format.js";

const STATUS_DOT = { online: "bg-online", away: "bg-warn", offline: "bg-subtle" };
const STATUS_LABEL = { online: "Online", away: "Away", offline: "Offline" };

/**
 * Avatar: uploaded image, chosen preset color, or a generated tint — always with initials as fallback.
 * `status` (online | away | offline) draws a presence dot; the legacy `online` boolean still works.
 */
function Avatar({ name, userId, avatar, size = 36, status, online }) {
  const [broken, setBroken] = useState(false);
  const presence = status ?? (online === undefined ? undefined : online ? "online" : "offline");
  const preset = avatar?.kind === "preset" ? AVATAR_PRESETS[avatar.preset] : null;
  const [bg, fg] = preset ?? tintFor(userId ?? name);
  const showImage = avatar?.kind === "image" && userId && !broken;

  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {showImage ? (
        <img
          src={avatarUrl(userId, avatar.version)}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setBroken(true)}
          className="h-full w-full rounded-full bg-surface-3 object-cover"
        />
      ) : (
        <span
          className="inline-flex h-full w-full select-none items-center justify-center rounded-full font-semibold"
          style={{ background: bg, color: fg, fontSize: Math.round(size * 0.38) }}
          aria-hidden="true"
        >
          {initials(name)}
        </span>
      )}
      {presence && (
        <span
          className={`absolute -right-0.5 -bottom-0.5 rounded-full border-2 border-surface ${STATUS_DOT[presence]}`}
          style={{ width: Math.max(10, size * 0.32), height: Math.max(10, size * 0.32) }}
          title={STATUS_LABEL[presence]}
          aria-hidden="true"
        />
      )}
    </span>
  );
}

export default memo(Avatar);

/** Convenience: avatar for a member/user object. */
export function UserAvatar({ user, size, status }) {
  if (!user) return null;
  return (
    <Avatar
      name={user.displayName || user.username}
      userId={user.userId ?? user.id}
      avatar={user.avatar}
      size={size}
      status={status}
    />
  );
}
