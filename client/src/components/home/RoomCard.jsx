import { Link } from "react-router-dom";
import { formatDate, plural, ttlLabel } from "../../utils/format.js";
import { LinkIcon, ShieldIcon, TimerIcon } from "../icons/Icons.jsx";
import CodeTiles from "../ui/CodeTiles.jsx";

export default function RoomCard({ room }) {
  const fill = Math.min(100, Math.round((room.memberCount / room.maxUsers) * 100));
  const full = room.memberCount >= room.maxUsers;

  return (
    <Link
      to={`/r/${room.code}`}
      className="group flex flex-col rounded-2xl border border-line bg-surface p-5 transition-colors hover:border-line-strong hover:bg-surface-2/40 focus-visible:border-accent"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-[17px] font-semibold tracking-tight">{room.name}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
            {room.isAdmin ? (
              <span className="inline-flex items-center gap-1 text-accent">
                <ShieldIcon size={14} />
                You're the admin
              </span>
            ) : (
              <>Joined {formatDate(room.joinedAt)}</>
            )}
            <span className="inline-flex items-center gap-1 text-xs text-subtle" title="Message lifetime">
              <TimerIcon size={13} />
              {ttlLabel(room.messageTtlSeconds, { short: true })}
            </span>
            {room.inviteOnly && (
              <span className="inline-flex items-center gap-1 text-xs text-subtle">
                <LinkIcon size={13} />
                Invite-only
              </span>
            )}
          </p>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium tabular ${
            room.onlineCount > 0 ? "bg-online/10 text-online" : "bg-surface-2 text-subtle"
          }`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${room.onlineCount > 0 ? "bg-online" : "bg-subtle"}`} aria-hidden="true" />
          {room.onlineCount > 0 ? `${room.onlineCount} online` : "No one online"}
        </span>
      </div>

      <div className="mt-5 flex items-end justify-between gap-4">
        <div>
          <p className="mb-1.5 text-xs text-subtle">Room ID</p>
          <CodeTiles code={room.code} size="sm" label={`Room ID ${room.code}`} />
        </div>
        <div className="w-28 text-right">
          <p className="text-xs text-muted tabular">
            {room.memberCount} / {room.maxUsers} {full && <span className="text-warn">full</span>}
          </p>
          <div
            className="mt-2 h-1 overflow-hidden rounded-full bg-surface-3"
            role="meter"
            aria-label="Room capacity"
            aria-valuemin={0}
            aria-valuemax={room.maxUsers}
            aria-valuenow={room.memberCount}
          >
            <div className={`h-full rounded-full ${full ? "bg-warn" : "bg-primary"}`} style={{ width: `${fill}%` }} />
          </div>
          <p className="mt-1.5 text-xs text-subtle">{plural(room.memberCount, "member")}</p>
        </div>
      </div>
    </Link>
  );
}

export function RoomCardSkeleton() {
  return (
    <div className="rounded-2xl border border-line bg-surface p-5" aria-hidden="true">
      <div className="h-5 w-2/3 animate-pulse rounded-md bg-surface-2" />
      <div className="mt-2 h-4 w-1/3 animate-pulse rounded-md bg-surface-2" />
      <div className="mt-6 flex justify-between">
        <div className="h-6 w-36 animate-pulse rounded-md bg-surface-2" />
        <div className="h-6 w-20 animate-pulse rounded-md bg-surface-2" />
      </div>
    </div>
  );
}
