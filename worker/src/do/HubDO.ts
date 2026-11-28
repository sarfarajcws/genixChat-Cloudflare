import { DurableObject } from "cloudflare:workers";
import { getConfig } from "../config";
import { SOCKET_LIMITS } from "../constants";
import { createDb } from "../db/client";
import { NO_PRESENCE, type ActorLite, type Deps, type PresenceMap, type RoomLite } from "../deps";
import { SlidingWindowLimiter } from "../lib/rateLimiter";
import { Passwords } from "../password/client";
import { S2C } from "../realtime/events";
import { registerHandlers, type HandlerCtx } from "../realtime/handlers";
import { Io, Sock, type SocketData } from "../realtime/io";
import {
  MAX_PAYLOAD_BYTES,
  PING,
  PING_INTERVAL_MS,
  PING_TIMEOUT_MS,
  connectErrorPacket,
  connectedPacket,
  openPacket,
  parseClientFrame,
} from "../realtime/protocol";
import { Realtime } from "../realtime/realtime";
import { SessionRegistry } from "../realtime/runtime/SessionRegistry";
import { configureSecurityLog, logError, securityEvent } from "../securityLog";
import type { Env } from "../types";

/** What the Worker forwards after authenticating the upgrade request (header x-genix-auth). */
export type HubAuth =
  | { ok: true; user: { id: string; username: string; displayName: string | null }; sessionId: string; expiresAt: number }
  | { ok: false };

interface Conn {
  sid: string;
  auth: HubAuth;
  sock?: Sock;
  floodStart: number;
  floodCount: number;
  lastPingAt: number;
  awaitingPong: boolean;
}

const MAX_TIMEOUT = 2 ** 31 - 1;
const TICK_MS = 5_000;
const [FLOOD_LIMIT, FLOOD_WINDOW] = SOCKET_LIMITS.socketFlood;

/**
 * The realtime hub: ONE Durable Object instance ("global") that owns every live connection and every
 * in-memory conversation, exactly like the single Node process of the previous server. Nothing here
 * is persisted: messages, typing state and presence live in this object's memory and vanish with it.
 *
 *  - Browsers connect to /socket.io (WebSocket); the Worker authenticates the cookie and forwards
 *    the upgrade here. We speak the Socket.IO protocol so the existing client works unchanged.
 *  - REST routes call the RPC methods below after their database change succeeded (join, kick, ...).
 *  - Sockets use the WebSocket Hibernation API so each incoming event gets its own CPU and
 *    subrequest budget. A standing timer (ping/expiry) keeps this object resident while anyone is
 *    connected; if the platform restarts it anyway, sockets are closed with 1012 and clients reconnect
 *    and re-enter their rooms (same as a redeploy of the old server).
 */
export class HubDO extends DurableObject<Env> {
  #io = new Io();
  #deps: Deps;
  #rt: Realtime;
  #registry = new SessionRegistry();
  #limiter = new SlidingWindowLimiter();
  #conns = new Map<WebSocket, Conn>();
  #tick: ReturnType<typeof setInterval> | null = null;
  #handlerCtx: HandlerCtx;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const cfg = getConfig(env);
    configureSecurityLog({ enabled: cfg.securityLog });
    this.#deps = {
      cfg,
      db: createDb(cfg),
      passwords: new Passwords(env.HASHER),
      waitUntil: (p) => ctx.waitUntil(p),
    };
    this.#rt = new Realtime(this.#io, this.#deps);
    this.#handlerCtx = { io: this.#io, rt: this.#rt, deps: this.#deps, limiter: this.#limiter };

    // After a hibernation/eviction wake-up any surviving sockets have lost their in-memory state.
    // Close them so clients reconnect and re-enter rooms cleanly.
    for (const ws of ctx.getWebSockets()) {
      try {
        ws.close(1012, "server restarted");
      } catch {
        // ignore
      }
    }
  }

  // ---------------------------------------------------------------- WebSocket entry

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("Expected WebSocket", { status: 426 });

    let auth: HubAuth = { ok: false };
    try {
      auth = JSON.parse(request.headers.get("x-genix-auth") ?? "") as HubAuth;
    } catch {
      // treated as unauthenticated
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    const sid = crypto.randomUUID().replace(/-/g, "").slice(0, 20);
    this.#conns.set(server, { sid, auth, floodStart: Date.now(), floodCount: 0, lastPingAt: Date.now(), awaitingPong: false });
    server.send(openPacket(sid));
    this.#startTick();
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const conn = this.#conns.get(ws);
    if (!conn) {
      ws.close(1012, "server restarted");
      return;
    }
    if (typeof message !== "string" || message.length > MAX_PAYLOAD_BYTES) {
      this.#drop(ws, conn, 1009, "unsupported payload");
      return;
    }

    const packet = parseClientFrame(message);
    switch (packet.kind) {
      case "pong":
        conn.awaitingPong = false;
        return;
      case "ping":
        ws.send("3");
        return;
      case "close":
        this.#drop(ws, conn, 1000, "client closed");
        return;
      case "connect":
        this.#connect(ws, conn);
        return;
      case "disconnect":
        this.#drop(ws, conn, 1000, "client disconnected");
        return;
      case "event":
        await this.#dispatch(ws, conn, packet);
        return;
      case "ack":
        return;
      case "unsupported":
      case "invalid":
        this.#drop(ws, conn, 1002, "protocol error");
    }
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    this.#cleanup(ws);
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code);
    } catch {
      // already closed
    }
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.#cleanup(ws);
  }

  // ---------------------------------------------------------------- connection lifecycle

  #connect(ws: WebSocket, conn: Conn) {
    if (conn.sock) return; // duplicate CONNECT
    if (!conn.auth.ok) {
      securityEvent("socket_unauthorized", {});
      ws.send(connectErrorPacket("UNAUTHORIZED"));
      this.#drop(ws, conn, 1008, "unauthorized");
      return;
    }
    const { user, sessionId, expiresAt } = conn.auth;
    const data: SocketData = {
      user: { id: user.id, username: user.username, displayName: user.displayName ?? null },
      sessionId,
      sessionExpiresAt: expiresAt,
      rooms: new Map(),
      away: false,
    };
    const sock = new Sock(conn.sid, ws, this.#io, data);
    conn.sock = sock;
    this.#io.add(sock);
    sock.join(`user:${user.id}`);
    this.#registry.add(sessionId, sock.id);
    registerHandlers(this.#handlerCtx, sock);

    // Drop the connection when the session expires.
    const expiry = setTimeout(
      () => {
        sock.emit(S2C.SESSION_EXPIRED);
        sock.disconnect();
      },
      Math.max(Math.min(expiresAt - Date.now(), MAX_TIMEOUT), 0),
    );
    sock.onDisconnect(() => {
      // Server-initiated disconnects (revoked session, expiry, kick) must also release the
      // connection record, otherwise it lingers until the next failed ping.
      this.#conns.delete(ws);
      if (this.#conns.size === 0) this.#stopTick();
      clearTimeout(expiry);
      this.#registry.remove(sessionId, sock.id);
    });

    sock.sendRaw(connectedPacket(sock.id));
  }

  async #dispatch(ws: WebSocket, conn: Conn, packet: { id: number | null; event: string; args: unknown[] }) {
    const sock = conn.sock;
    if (!sock) {
      this.#drop(ws, conn, 1002, "not connected");
      return;
    }
    // Flood guard: too many events on one connection drops it.
    const now = Date.now();
    if (now - conn.floodStart > FLOOD_WINDOW) {
      conn.floodStart = now;
      conn.floodCount = 0;
    }
    if (++conn.floodCount > FLOOD_LIMIT) {
      securityEvent("socket_flood_disconnect", { userId: sock.data.user.id, sessionId: sock.data.sessionId });
      this.#drop(ws, conn, 1008, "flood");
      return;
    }

    const handler = sock.handlers.get(packet.event);
    if (!handler) return;
    const ack = packet.id === null ? undefined : (response: unknown) => sock.ack(packet.id as number, [response]);
    try {
      await handler(packet.args[0], ack);
    } catch (err) {
      logError(`socket ${packet.event}`, err);
    }
  }

  #drop(ws: WebSocket, conn: Conn, code: number, reason: string) {
    this.#cleanup(ws);
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
    void conn;
  }

  #cleanup(ws: WebSocket) {
    const conn = this.#conns.get(ws);
    if (!conn) return;
    this.#conns.delete(ws);
    if (conn.sock) this.#io.remove(conn.sock);
    if (this.#conns.size === 0) this.#stopTick();
  }

  /** Engine.IO keepalive: ping each client every 20 s and drop those that stop answering. */
  #startTick() {
    if (this.#tick) return;
    this.#tick = setInterval(() => {
      const now = Date.now();
      for (const [ws, conn] of this.#conns) {
        if (conn.awaitingPong) {
          if (now - conn.lastPingAt > PING_TIMEOUT_MS) this.#drop(ws, conn, 1001, "ping timeout");
        } else if (now - conn.lastPingAt >= PING_INTERVAL_MS) {
          conn.lastPingAt = now;
          conn.awaitingPong = true;
          try {
            ws.send(PING);
          } catch {
            this.#cleanup(ws);
          }
        }
      }
    }, TICK_MS);
  }

  #stopTick() {
    if (this.#tick) clearInterval(this.#tick);
    this.#tick = null;
  }

  // ---------------------------------------------------------------- RPC for the REST Worker
  // (Every method is best-effort for the caller: the database change has already succeeded.)

  /** Presence of the given rooms, for room lists and member lists. */
  presence(roomIds: string[]): PresenceMap {
    const out: PresenceMap = {};
    for (const id of roomIds) {
      const snapshot = this.#rt.presenceOf(id);
      if (snapshot !== NO_PRESENCE) out[id] = snapshot;
    }
    return out;
  }

  markRecentJoin(roomId: string, userId: string) {
    this.#rt.markRecentJoin(roomId, userId);
  }

  notifyRoomsChanged(userIds: string[]) {
    this.#rt.notifyRoomsChanged(userIds);
  }

  onMemberJoined(room: RoomLite, user: ActorLite) {
    return this.#rt.onMemberJoined(room, user);
  }

  onMemberLeft(room: RoomLite, user: ActorLite) {
    return this.#rt.onMemberLeft(room, user);
  }

  onMemberKicked(room: RoomLite, user: ActorLite) {
    return this.#rt.onMemberKicked(room, user);
  }

  onMemberBanned(room: RoomLite, user: ActorLite) {
    return this.#rt.onMemberBanned(room, user);
  }

  onMemberUnbanned(room: RoomLite, user: ActorLite) {
    this.#rt.onMemberUnbanned(room, user);
  }

  onRoomDeleted(room: RoomLite, memberIds: string[]) {
    this.#rt.onRoomDeleted(room, memberIds);
  }

  onRoomSettingsChanged(room: RoomLite, changes: string[], admin: ActorLite) {
    this.#rt.onRoomSettingsChanged(room, changes, admin);
  }

  onInvitesChanged(room: RoomLite) {
    this.#rt.onInvitesChanged(room);
  }

  onProfileChanged(user: ActorLite & { avatar: unknown }) {
    return this.#rt.onProfileChanged(user);
  }

  /** Immediately disconnects every socket that belongs to (now revoked) sessions. */
  disconnectSessions(sessionIds: string[], reason = "revoked") {
    let count = 0;
    for (const sessionId of sessionIds) {
      for (const socketId of this.#registry.take(sessionId)) {
        const sock = this.#io.sockets.get(socketId);
        if (!sock) continue;
        sock.emit(S2C.SESSION_REVOKED, { reason });
        sock.disconnect();
        count++;
      }
    }
    return count;
  }

  /** Diagnostics for tests and operators: counts only, never content. */
  stats() {
    return { sockets: this.#io.sockets.size, rooms: this.#rt.runtimes.roomCount(), messages: this.#rt.runtimes.totalMessageCount() };
  }
}
