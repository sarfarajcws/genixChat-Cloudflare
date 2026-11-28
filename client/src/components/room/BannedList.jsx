import { useCallback, useEffect, useState } from "react";
import { roomsApi } from "../../api/rooms.js";
import { useToast } from "../../context/ToastContext.jsx";
import { useSocketEvent } from "../../hooks/useSocketEvent.js";
import { S2C } from "../../lib/socketEvents.js";
import { errorMessage } from "../../utils/errors.js";
import { formatDate } from "../../utils/format.js";
import { BanIcon } from "../icons/Icons.jsx";
import { UserAvatar } from "../ui/Avatar.jsx";
import Button from "../ui/Button.jsx";
import Spinner from "../ui/Spinner.jsx";

export default function BannedList({ code, onCountChange }) {
  const toast = useToast();
  const [bans, setBans] = useState([]);
  const [status, setStatus] = useState("loading");
  const [pending, setPending] = useState(null);

  const load = useCallback(async () => {
    try {
      const { bans } = await roomsApi.bans(code);
      setBans(bans);
      onCountChange?.(bans.length);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, [code, onCountChange]);

  useEffect(() => {
    load();
  }, [load]);

  useSocketEvent(S2C.BANS_CHANGED, (p) => p.code === code && load());

  const unban = async (ban) => {
    setPending(ban.userId);
    try {
      await roomsApi.unban(code, ban.userId);
      setBans((b) => b.filter((x) => x.userId !== ban.userId));
      toast.success(`${ban.displayName || ban.username} was unbanned. They can join again.`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setPending(null);
    }
  };

  if (status === "loading") {
    return (
      <div className="flex justify-center py-10 text-subtle">
        <Spinner size={18} />
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className="px-4 py-8 text-center text-sm text-muted">
        Couldn't load the banned list.{" "}
        <button type="button" onClick={load} className="text-accent underline underline-offset-2">
          Try again
        </button>
      </div>
    );
  }
  if (bans.length === 0) {
    return (
      <div className="flex flex-col items-center px-6 py-10 text-center">
        <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl border border-line-strong bg-surface-2 text-subtle">
          <BanIcon size={18} />
        </span>
        <p className="text-sm font-medium">No one is banned</p>
        <p className="mt-1 text-xs leading-relaxed text-muted">People you ban appear here. They can't rejoin until you unban them.</p>
      </div>
    );
  }

  return (
    <ul className="space-y-0.5 p-2">
      {bans.map((ban) => (
        <li key={ban.userId} className="flex items-center gap-3 rounded-xl px-2 py-2">
          <UserAvatar user={ban} size={34} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{ban.displayName || ban.username}</p>
            <p className="text-xs text-subtle">Banned {formatDate(ban.bannedAt)}</p>
          </div>
          <Button size="sm" variant="secondary" loading={pending === ban.userId} onClick={() => unban(ban)}>
            Unban
          </Button>
        </li>
      ))}
    </ul>
  );
}
