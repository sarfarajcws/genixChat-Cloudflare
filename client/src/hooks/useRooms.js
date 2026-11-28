import { useCallback, useEffect, useRef, useState } from "react";
import { roomsApi } from "../api/rooms.js";
import { S2C } from "../lib/socketEvents.js";
import { useSocket } from "../context/SocketContext.jsx";
import { useSocketEvent } from "./useSocketEvent.js";

const REFRESH_MS = 30_000;

/**
 * The signed-in user's rooms, kept fresh via socket notifications and focus. The slow poll is only a
 * fallback while the socket is down: polling while connected would cost two backend requests per tick
 * per open tab (free-tier quota) and keep the database awake around the clock.
 */
export function useRooms() {
  const [rooms, setRooms] = useState([]);
  const [status, setStatus] = useState("loading"); // loading | ready | error
  const [error, setError] = useState(null);
  const inflight = useRef(null);
  const { status: socketStatus } = useSocket() ?? {};
  const socketUp = useRef(false);
  socketUp.current = socketStatus === "connected";

  const load = useCallback(async ({ silent = false } = {}) => {
    inflight.current?.abort();
    const controller = new AbortController();
    inflight.current = controller;
    if (!silent) setStatus((s) => (s === "ready" ? s : "loading"));
    try {
      const { rooms } = await roomsApi.list({ signal: controller.signal });
      setRooms(rooms);
      setStatus("ready");
      setError(null);
    } catch (err) {
      if (err.name === "AbortError") return;
      setError(err);
      setStatus((s) => (s === "ready" ? s : "error"));
    }
  }, []);

  useEffect(() => {
    load();
    const onFocus = () => document.visibilityState === "visible" && load({ silent: true });
    document.addEventListener("visibilitychange", onFocus);
    const timer = setInterval(() => document.visibilityState === "visible" && !socketUp.current && load({ silent: true }), REFRESH_MS);
    return () => {
      document.removeEventListener("visibilitychange", onFocus);
      clearInterval(timer);
      inflight.current?.abort();
    };
  }, [load]);

  const refresh = useCallback(() => load({ silent: true }), [load]);
  useSocketEvent(S2C.ROOMS_CHANGED, refresh);
  useSocketEvent(S2C.ROOM_DELETED, refresh);
  useSocketEvent(S2C.ROOM_REMOVED, refresh);
  useSocketEvent("connect", refresh);
  // Live online counts for rooms whose realtime channel this tab is in.
  useSocketEvent(S2C.PRESENCE_UPDATE, (p) =>
    setRooms((list) => list.map((r) => (r.id === p?.roomId ? { ...r, onlineCount: p.onlineCount } : r))),
  );

  return { rooms, status, error, reload: load, setRooms };
}
