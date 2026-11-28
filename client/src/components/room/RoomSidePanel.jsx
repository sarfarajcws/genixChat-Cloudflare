import { useMemo, useState } from "react";
import { ttlLabel } from "../../utils/format.js";
import { LinkIcon, LockIcon, SettingsIcon, ShieldIcon, TimerIcon } from "../icons/Icons.jsx";
import Button from "../ui/Button.jsx";
import CodeTiles from "../ui/CodeTiles.jsx";
import BannedList from "./BannedList.jsx";
import MemberRow from "./MemberRow.jsx";

const ORDER = { online: 0, away: 1, offline: 2 };

export default function RoomSidePanel({ room, members, meId, onKick, onBan, onOpenProfile, onOpenInvites, onOpenSettings }) {
  const [tab, setTab] = useState("members");
  const [banCount, setBanCount] = useState(null);
  const isAdmin = room?.isAdmin;

  const sorted = useMemo(
    () =>
      [...members].sort((a, b) => {
        if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1;
        const sa = ORDER[a.status ?? (a.online ? "online" : "offline")];
        const sb = ORDER[b.status ?? (b.online ? "online" : "offline")];
        if (sa !== sb) return sa - sb;
        return (a.displayName || a.username).localeCompare(b.displayName || b.username);
      }),
    [members],
  );
  const online = members.filter((m) => m.online).length;

  const tabs = [
    { id: "members", label: "Members", count: members.length },
    ...(isAdmin ? [{ id: "banned", label: "Banned", count: banCount }] : []),
  ];

  return (
    <div className="flex h-full flex-col">
      {room && (
        <section className="border-b border-line px-5 py-5" aria-label="Room details">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="mb-2 text-xs text-subtle">Room ID</p>
              <CodeTiles code={room.code} size="md" label={`Room ID ${room.code}`} />
            </div>
            {room.inviteOnly && (
              <span className="rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">Invite-only</span>
            )}
          </div>
          <p className="mt-3 text-xs text-muted tabular">
            {members.length} of {room.maxUsers} members · {online} online
          </p>
          <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-muted">
            <TimerIcon size={14} className="mt-0.5 shrink-0 text-accent" />
            <span>
              {room.messageTtlSeconds ? (
                <>
                  Messages disappear after <strong className="font-medium text-fg">{ttlLabel(room.messageTtlSeconds)}</strong>, or sooner if everyone leaves or the server restarts.
                </>
              ) : (
                <>Messages disappear when everyone leaves, or if the server restarts.</>
              )}
            </span>
          </p>
          <p className="mt-2 flex items-start gap-2 text-xs leading-relaxed text-subtle">
            <LockIcon size={14} className="mt-0.5 shrink-0 text-accent" />
            Messages are never saved to a database, your device, or logs.
          </p>
          {!room.adminPresent && (
            <p className="mt-3 flex items-start gap-2 rounded-lg bg-surface-2 px-2.5 py-2 text-xs leading-relaxed text-muted">
              <ShieldIcon size={14} className="mt-0.5 shrink-0" />
              The admin has left. Their tools return when they rejoin.
            </p>
          )}
          {isAdmin && (
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button size="sm" variant="secondary" onClick={onOpenInvites}>
                <LinkIcon size={15} />
                Invite
              </Button>
              <Button size="sm" variant="secondary" onClick={onOpenSettings}>
                <SettingsIcon size={15} />
                Settings
              </Button>
            </div>
          )}
        </section>
      )}

      {tabs.length > 1 ? (
        <div role="tablist" aria-label="Member lists" className="flex gap-1 border-b border-line px-3 pt-2">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              type="button"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 pt-1.5 pb-2.5 text-sm font-medium transition-colors ${
                tab === t.id ? "border-accent text-fg" : "border-transparent text-muted hover:text-fg"
              }`}
            >
              {t.label}
              {t.count !== null && t.count !== undefined && <span className="text-xs text-subtle tabular">{t.count}</span>}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex items-center justify-between px-5 pt-4 pb-1">
          <h2 className="text-sm font-medium">Members</h2>
          <span className="text-xs text-subtle tabular">{online} online</span>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin">
        {tab === "members" || !isAdmin ? (
          <ul id="panel-members" role={isAdmin ? "tabpanel" : undefined} aria-labelledby={isAdmin ? "tab-members" : undefined} className="space-y-0.5 p-2">
            {sorted.map((m) => (
              <MemberRow key={m.userId} member={m} isMe={m.userId === meId} canModerate={isAdmin} onKick={onKick} onBan={onBan} onOpen={onOpenProfile} />
            ))}
          </ul>
        ) : (
          <div id="panel-banned" role="tabpanel" aria-labelledby="tab-banned">
            <BannedList code={room.code} onCountChange={setBanCount} />
          </div>
        )}
      </div>
    </div>
  );
}
