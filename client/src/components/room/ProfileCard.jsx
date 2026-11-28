import { formatDate, formatMonth } from "../../utils/format.js";
import { BanIcon, ShieldIcon, UserMinusIcon } from "../icons/Icons.jsx";
import { UserAvatar } from "../ui/Avatar.jsx";
import Button from "../ui/Button.jsx";
import Modal from "../ui/Modal.jsx";

const STATUS = {
  online: { label: "Online in this room", dot: "bg-online", text: "text-online" },
  away: { label: "Away", dot: "bg-warn", text: "text-warn" },
  offline: { label: "Not in this room right now", dot: "bg-subtle", text: "text-subtle" },
};

/**
 * Profile popup for a room member. Shows only what members can already see: avatar, display name,
 * username, room presence, role, and coarse dates. No other personal information exists.
 */
export default function ProfileCard({ member, isMe, canModerate, onClose, onKick, onBan }) {
  if (!member) return null;
  const status = STATUS[member.status ?? (member.online ? "online" : "offline")];
  const name = member.displayName || member.username;

  return (
    <Modal open onClose={onClose} title="Profile" size="sm">
      <div className="flex flex-col items-center text-center">
        <UserAvatar user={member} size={88} status={member.status} />
        <h3 className="mt-4 max-w-full truncate text-xl font-semibold tracking-tight">
          {name}
          {isMe && <span className="ml-1.5 text-base font-normal text-subtle">(you)</span>}
        </h3>
        <p className="mt-0.5 text-sm text-muted">@{member.username}</p>
        <p className={`mt-3 inline-flex items-center gap-2 rounded-full bg-surface-2 px-3 py-1 text-xs font-medium ${status.text}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} aria-hidden="true" />
          {status.label}
        </p>
      </div>

      <dl className="mt-6 divide-y divide-line rounded-2xl border border-line bg-surface-2/40 text-sm">
        {member.isAdmin && (
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-muted">Role</dt>
            <dd className="inline-flex items-center gap-1.5 font-medium text-accent">
              <ShieldIcon size={14} />
              Room admin
            </dd>
          </div>
        )}
        {member.joinedAt && (
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-muted">Joined this room</dt>
            <dd className="font-medium">{formatDate(member.joinedAt)}</dd>
          </div>
        )}
        {member.memberSince && (
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <dt className="text-muted">On Genix since</dt>
            <dd className="font-medium">{formatMonth(member.memberSince)}</dd>
          </div>
        )}
      </dl>

      {canModerate && !isMe && !member.isAdmin && (
        <div className="mt-5 grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => onKick(member)}>
            <UserMinusIcon size={16} />
            Kick
          </Button>
          <Button variant="danger-ghost" className="border border-danger/30" onClick={() => onBan(member)}>
            <BanIcon size={16} />
            Ban
          </Button>
        </div>
      )}
    </Modal>
  );
}
