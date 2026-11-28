import { useEffect, useState } from "react";
import { WifiOffIcon } from "../icons/Icons.jsx";
import Spinner from "../ui/Spinner.jsx";

/**
 * Connection state. Nothing typed or received is saved while offline; the room re-syncs from
 * server memory on reconnect. A long reconnect usually means the free-tier server is waking up.
 */
export default function ConnectionBanner({ status }) {
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (status !== "reconnecting" && status !== "connecting") {
      setSlow(false);
      return undefined;
    }
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, [status]);

  if (status === "connected" || status === "idle") return null;
  const copy = {
    connecting: slow ? "Waking up the server — this can take up to a minute…" : "Connecting…",
    reconnecting: slow ? "Still reconnecting. The server may be restarting or waking up…" : "Connection lost. Reconnecting…",
    offline: "You're offline. Messages aren't saved on this device — chat resumes when you reconnect.",
  }[status];
  return (
    <div
      role="status"
      className="flex shrink-0 animate-fade-in items-center justify-center gap-2 border-b border-warn/20 bg-warn/10 px-4 py-2 text-center text-sm text-warn"
    >
      {status === "offline" ? <WifiOffIcon size={16} className="shrink-0" /> : <Spinner size={14} className="shrink-0" />}
      {copy}
    </div>
  );
}
