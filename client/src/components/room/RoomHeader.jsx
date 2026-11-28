import { Link } from "react-router-dom";
import { ttlLabel } from "../../utils/format.js";
import { ArrowLeftIcon, MoreIcon, SearchIcon, TimerIcon, UsersIcon } from "../icons/Icons.jsx";
import IconButton from "../ui/IconButton.jsx";
import Menu from "../ui/Menu.jsx";

export default function RoomHeader({ room, onlineCount, memberCount, onOpenMembers, onOpenSearch, menuItems, hideControls = false, title }) {
  return (
    <header className="relative z-20 flex shrink-0 items-center gap-1 border-b border-line bg-bg/90 px-1.5 pt-[env(safe-area-inset-top)] backdrop-blur-md sm:gap-2 sm:px-4">
      <div className="flex h-14 min-w-0 flex-1 items-center gap-1.5 sm:h-16 sm:gap-2">
        <Link
          to="/"
          aria-label="Back to rooms"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg xl:hidden"
        >
          <ArrowLeftIcon size={20} />
        </Link>

        <button
          type="button"
          onClick={onOpenMembers}
          disabled={hideControls}
          className="min-w-0 flex-1 rounded-lg py-1 text-left lg:pointer-events-none xl:pl-2"
          aria-label={room ? `${room.name}. Room details and members` : undefined}
        >
          <h1 className="truncate text-[16px] font-semibold tracking-tight sm:text-[17px]">{title ?? room?.name ?? "Loading room…"}</h1>
          {!hideControls && (
            <p className="flex items-center gap-2 text-xs text-muted tabular" aria-live="polite">
              <span className="inline-flex items-center gap-1.5">
                <span className={`h-1.5 w-1.5 rounded-full ${onlineCount > 0 ? "bg-online" : "bg-subtle"}`} aria-hidden="true" />
                <span className={onlineCount > 0 ? "text-online" : ""}>{onlineCount} online</span>
              </span>
              {room && (
                <span className="inline-flex items-center gap-1 text-subtle" title="Message lifetime">
                  <TimerIcon size={12} />
                  {ttlLabel(room.messageTtlSeconds, { short: true })}
                </span>
              )}
              {room && (
                <span className="hidden text-subtle sm:inline">
                  {memberCount} of {room.maxUsers} members
                </span>
              )}
            </p>
          )}
        </button>
      </div>

      {!hideControls && (
        <div className="flex items-center gap-0.5 sm:gap-1">
          <IconButton label="Search messages (Ctrl+K)" onClick={onOpenSearch} className="h-10 w-10">
            <SearchIcon size={19} />
          </IconButton>
          <button
            type="button"
            onClick={onOpenMembers}
            className="relative inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-muted hover:bg-surface-2 hover:text-fg lg:hidden"
            aria-label={`Members, ${onlineCount} online`}
          >
            <UsersIcon size={19} />
            <span className="text-sm tabular">{memberCount}</span>
          </button>
          {menuItems.some((i) => !i.hidden) && (
            <Menu
              label="Room options"
              items={menuItems}
              trigger={(props) => (
                <IconButton {...props} label="Room options" className="h-10 w-10">
                  <MoreIcon size={20} />
                </IconButton>
              )}
            />
          )}
        </div>
      )}
    </header>
  );
}
