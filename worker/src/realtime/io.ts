import { ackPacket, eventPacket } from "./protocol";

export type Ack = (response: unknown) => void;
export type EventHandler = (payload: unknown, ack: Ack | undefined) => unknown;

export interface SocketData {
  user: { id: string; username: string; displayName: string | null };
  sessionId: string;
  sessionExpiresAt: number;
  /** room code -> room id for rooms this connection has entered */
  rooms: Map<string, string>;
  away: boolean;
}

/**
 * One connected, authenticated client. API shaped like a Socket.IO server-side socket so the
 * event handlers (which came from the Express server) stay almost unchanged.
 */
export class Sock {
  readonly handlers = new Map<string, EventHandler>();
  readonly channels = new Set<string>();
  readonly disconnectHooks: Array<() => void> = [];
  closed = false;
  lastPingSentAt = 0;
  awaitingPong = false;

  constructor(
    readonly id: string,
    readonly ws: WebSocket,
    private io: Io,
    public data: SocketData,
  ) {}

  on(event: string, handler: EventHandler) {
    this.handlers.set(event, handler);
  }

  onDisconnect(hook: () => void) {
    this.disconnectHooks.push(hook);
  }

  /** Sends one text frame; a socket that has already gone away is ignored. */
  sendRaw(frame: string) {
    if (this.closed) return;
    try {
      this.ws.send(frame);
    } catch {
      // The peer is gone; the close handler will clean up.
    }
  }

  emit(event: string, ...args: unknown[]) {
    this.sendRaw(eventPacket(event, args));
  }

  ack(id: number, args: unknown[]) {
    this.sendRaw(ackPacket(id, args));
  }

  join(channel: string) {
    this.channels.add(channel);
    this.io.addToChannel(channel, this);
  }

  leave(channel: string) {
    this.channels.delete(channel);
    this.io.removeFromChannel(channel, this);
  }

  /** Closes the underlying connection (the client sees a transport close and reconnects). */
  disconnect(code = 1000, reason = "") {
    if (this.closed) return;
    try {
      this.ws.close(code, reason);
    } catch {
      // already closed
    }
    this.io.remove(this);
  }
}

/** Registry of live sockets and named channels ("rooms" in Socket.IO terms). */
export class Io {
  readonly sockets = new Map<string, Sock>();
  readonly channels = new Map<string, Set<string>>();

  add(sock: Sock) {
    this.sockets.set(sock.id, sock);
  }

  /** Detaches a socket from every channel and runs its disconnect hooks exactly once. */
  remove(sock: Sock) {
    if (sock.closed) return;
    sock.closed = true;
    this.sockets.delete(sock.id);
    for (const channel of [...sock.channels]) this.removeFromChannel(channel, sock);
    sock.channels.clear();
    for (const hook of sock.disconnectHooks) {
      try {
        hook();
      } catch {
        // a failing hook must not stop the others
      }
    }
  }

  addToChannel(channel: string, sock: Sock) {
    let set = this.channels.get(channel);
    if (!set) this.channels.set(channel, (set = new Set()));
    set.add(sock.id);
  }

  removeFromChannel(channel: string, sock: Sock) {
    const set = this.channels.get(channel);
    if (!set) return;
    set.delete(sock.id);
    if (set.size === 0) this.channels.delete(channel);
  }

  socketIdsIn(channel: string): Set<string> {
    return this.channels.get(channel) ?? new Set();
  }

  /** Emits to every socket in any of the channels, once each. */
  to(targets: string | string[]) {
    const names = Array.isArray(targets) ? targets : [targets];
    return {
      emit: (event: string, ...args: unknown[]) => {
        const recipients = new Set<string>();
        for (const name of names) for (const id of this.channels.get(name) ?? []) recipients.add(id);
        if (!recipients.size) return;
        const frame = eventPacket(event, args);
        for (const id of recipients) this.sockets.get(id)?.sendRaw(frame);
      },
    };
  }
}
