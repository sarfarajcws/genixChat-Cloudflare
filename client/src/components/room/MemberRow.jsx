import { memo } from "react";
import { BanIcon, MoreIcon, ShieldIcon, UserMinusIcon } from "../icons/Icons.jsx";
import { UserAvatar } from "../ui/Avatar.jsx";
import IconButton from "../ui/IconButton.jsx";
import Menu from "../ui/Menu.jsx";

const STATUS_COPY = { online: "Online", away: "Away", offline: "Offline" };
const STATUS_TONE = { online: "text-online", away: "text-warn", offline: "text-subtle" };

function MemberRow({ member, isMe, canModerate, onKick, onBan, onOpen }) {
  const status = member.status ?? (member.online ? "online" : "offline");
  const name = member.displayName || member.username;
  return (
    <li className="group flex items-center gap-1 rounded-xl hover:bg-surface-2/60">
      <button
        type="button"
        onClick={() => onOpen(member)}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-2 text-left"
        aria-label={`${name}, ${STATUS_COPY[status]}${member.isAdmin ? ", admin" : ""}. View profile`}
      >
        <UserAvatar user={member} size={36} status={status} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm">
            <span className="truncate font-medium">{name}</span>
            {isMe && <span className="shrink-0 text-subtle">(you)</span>}
          </p>
          <p className="flex items-center gap-1.5 text-xs">
            {member.isAdmin && (
              <span className="inline-flex items-center gap-1 text-accent">
                <ShieldIcon size={12} />
                Admin
              </span>
            )}
            <span className={STATUS_TONE[status]}>{STATUS_COPY[status]}</span>
            {member.displayName && <span className="truncate text-subtle">@{member.username}</span>}
          </p>
        </div>
      </button>
      {canModerate && !isMe && !member.isAdmin && (
        <Menu
          label={`Actions for ${name}`}
          items={[
            { label: "Kick from room", icon: <UserMinusIcon size={16} />, onSelect: () => onKick(member) },
            { label: "Ban from room", icon: <BanIcon size={16} />, tone: "danger", onSelect: () => onBan(member) },
          ]}
          trigger={(props) => (
            <IconButton
              {...props}
              label={`Actions for ${name}`}
              className="mr-1 h-8 w-8 opacity-100 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-visible:opacity-100 lg:aria-expanded:opacity-100"
            >
              <MoreIcon size={18} />
            </IconButton>
          )}
        />
      )}
    </li>
  );
}

export default memo(MemberRow);
