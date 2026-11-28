import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { io } from "socket.io-client";
import { API_ORIGIN } from "../lib/config.js";
import { C2S, S2C } from "../lib/socketEvents.js";
import { useAuth } from "./AuthContext.jsx";

const SocketContext = createContext({ socket: null, status: "idle" });

const IDLE_AWAY_MS = 5 * 60_000;

/**
 * One Socket.IO connection per signed-in tab. Auth rides on the HTTP-only cookie.
 * status: idle | connecting | connected | reconnecting | offline
 *
 * Offline never means "saved for later": nothing typed or received is persisted locally.
 * On reconnect, rooms re-enter and receive whatever is still in server memory.
 */
export function SocketProvider({ children }) {
  const { user, expire } = useAuth();
  const userId = user?.id;
  const [socket, setSocket] = useState(null);
  const [status, setStatus] = useState("idle");

  useEffect(() => {
    if (!userId) {
      setSocket(null);
      setStatus("idle");
      return undefined;
    }

    const options = {
      withCredentials: true,
      transports: ["websocket"],
      reconnectionDelay: 800,
      reconnectionDelayMax: 6000,
    };
    // Same-origin (dev proxy / Express-served build) or the configured backend origin.
    const s = API_ORIGIN ? io(API_ORIGIN, options) : io(options);
    setSocket(s);
    setStatus("connecting");

    // ---- presence: away when the tab is hidden or the user is idle ----
    let away = false;
    let idleTimer = null;
    const report = (next) => {
      if (next === away) return;
      away = next;
      if (s.connected) s.emit(C2S.PRESENCE_SET, { away });
    };
    const resetIdle = () => {
      clearTimeout(idleTimer);
      if (document.visibilityState === "visible") report(false);
      idleTimer = setTimeout(() => report(true), IDLE_AWAY_MS);
    };
    const onVisibility = () => (document.visibilityState === "hidden" ? report(true) : resetIdle());
    const activity = ["pointerdown", "keydown", "wheel", "touchstart"];
    activity.forEach((e) => window.addEventListener(e, resetIdle, { passive: true }));
    document.addEventListener("visibilitychange", onVisibility);
    resetIdle();

    const onConnect = () => {
      setStatus("connected");
      if (away) s.emit(C2S.PRESENCE_SET, { away: true });
    };
    const onDisconnect = (reason) => {
      // "io client disconnect" = we closed it on purpose (logout/unmount)
      if (reason === "io client disconnect") return;
      setStatus(navigator.onLine ? "reconnecting" : "offline");
    };
    const onConnectError = (err) => {
      if (err?.message === "UNAUTHORIZED") {
        s.disconnect();
        expire("Your session has ended. Log in again.");
        return;
      }
      setStatus(navigator.onLine ? "reconnecting" : "offline");
    };
    const onOffline = () => setStatus("offline");
    const onOnline = () => {
      if (!s.connected) {
        setStatus("reconnecting");
        s.connect();
      }
    };
    const onRevoked = ({ reason } = {}) => {
      s.disconnect();
      expire(reason === "logout" ? null : "You were signed out on this device.");
    };

    s.on("connect", onConnect);
    s.on("disconnect", onDisconnect);
    s.on("connect_error", onConnectError);
    s.on(S2C.SESSION_EXPIRED, () => expire("Your session expired. Log in again."));
    s.on(S2C.SESSION_REVOKED, onRevoked);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);

    return () => {
      clearTimeout(idleTimer);
      activity.forEach((e) => window.removeEventListener(e, resetIdle));
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      s.removeAllListeners();
      s.disconnect();
    };
  }, [userId, expire]);

  const value = useMemo(() => ({ socket, status }), [socket, status]);
  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

export const useSocket = () => useContext(SocketContext);
