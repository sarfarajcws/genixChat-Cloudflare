import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext.jsx";
import { LogOutIcon, UserIcon } from "../icons/Icons.jsx";
import { UserAvatar } from "../ui/Avatar.jsx";
import Menu from "../ui/Menu.jsx";

export default function UserMenu({ align = "right", side = "bottom", showName = true }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!user) return null;

  const onLogout = async () => {
    setBusy(true);
    await logout().catch(() => {});
    navigate("/login", { replace: true });
  };

  return (
    <Menu
      align={align}
      side={side}
      label="Account"
      trigger={(props) => (
        <button
          {...props}
          type="button"
          disabled={busy}
          className="flex items-center gap-2.5 rounded-xl py-1 pr-2.5 pl-1 text-sm transition-colors hover:bg-surface-2"
          aria-label={`Account: ${user.displayName || user.username}`}
        >
          <UserAvatar user={user} size={30} />
          {showName && <span className="max-w-[10rem] truncate font-medium">{user.displayName || user.username}</span>}
        </button>
      )}
      items={[
        { label: "Profile & devices", icon: <UserIcon size={16} />, onSelect: () => navigate("/settings") },
        { label: "Log out", icon: <LogOutIcon size={16} />, onSelect: onLogout },
      ]}
    />
  );
}
