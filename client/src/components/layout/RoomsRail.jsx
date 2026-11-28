import { NavLink } from "react-router-dom";
import { useRooms } from "../../hooks/useRooms.js";
import { ShieldIcon } from "../icons/Icons.jsx";
import Logo from "../ui/Logo.jsx";
import Spinner from "../ui/Spinner.jsx";
import UserMenu from "./UserMenu.jsx";

/** Desktop-only left rail listing the user's rooms for quick switching. */
export default function RoomsRail({ activeCode }) {
  const { rooms, status } = useRooms();

  return (
    <nav aria-label="Your rooms" className="hidden w-72 shrink-0 flex-col border-r border-line bg-surface xl:flex">
      <div className="flex h-16 items-center border-b border-line px-5">
        <NavLink to="/" className="rounded-lg" aria-label="Back to all rooms">
          <Logo />
        </NavLink>
      </div>
      <div className="flex items-center justify-between px-5 pt-5 pb-2">
        <NavLink to="/" className="text-sm font-medium text-muted hover:text-fg">
          Rooms
        </NavLink>
        <span className="text-xs text-subtle tabular">{status === "ready" ? rooms.length : ""}</span>
      </div>
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-3 pb-3 scrollbar-thin">
        {status === "loading" && (
          <li className="flex justify-center py-6 text-subtle">
            <Spinner size={18} />
          </li>
        )}
        {rooms.map((room) => {
          const active = room.code === activeCode;
          return (
            <li key={room.id}>
              <NavLink
                to={`/r/${room.code}`}
                aria-current={active ? "page" : undefined}
                className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors ${
                  active ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg"
                }`}
              >
                <span
                  className={`h-8 w-1 shrink-0 rounded-full ${active ? "bg-accent" : "bg-transparent"}`}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-medium">{room.name}</span>
                    {room.isAdmin && <ShieldIcon size={13} className="shrink-0 text-accent" aria-label="Admin" />}
                  </span>
                  <span className="mt-0.5 flex items-center gap-2 text-xs text-subtle tabular">
                    <span>{room.code}</span>
                    {room.onlineCount > 0 && (
                      <span className="flex items-center gap-1 text-online">
                        <span className="h-1.5 w-1.5 rounded-full bg-online" aria-hidden="true" />
                        {room.onlineCount} online
                      </span>
                    )}
                  </span>
                </span>
              </NavLink>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-line p-3">
        <UserMenu align="left" side="top" />
      </div>
    </nav>
  );
}
