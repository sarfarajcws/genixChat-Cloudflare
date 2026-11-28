import { NavLink } from "react-router-dom";
import { HomeIcon, UserIcon } from "../icons/Icons.jsx";

/** Bottom navigation on small screens (Home ↔ Profile & devices). Hidden from sm up. */
export default function MobileNav() {
  const item = ({ isActive }) =>
    `flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${isActive ? "text-accent" : "text-subtle"}`;
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md sm:hidden">
      <NavLink to="/" end className={item}>
        <HomeIcon size={21} />
        Rooms
      </NavLink>
      <NavLink to="/settings" className={item}>
        <UserIcon size={21} />
        Profile
      </NavLink>
    </nav>
  );
}
