/**
 * The subset of the Engine.IO v4 + Socket.IO v5 wire protocol needed by `socket.io-client` over a
 * WebSocket transport, default namespace only, text frames only (Genix never sends binary).
 *
 * Why not run the real Socket.IO server? It needs Node's http/net stack and a single process, neither
 * of which exist on Workers. Speaking the protocol directly lets the React client stay untouched.
 *
 *   Engine.IO packet  = one type digit + payload:  0 open, 1 close, 2 ping, 3 pong, 4 message
 *   Socket.IO packet  = one type digit + [ack id] + JSON:  0 connect, 1 disconnect, 2 event,
 *                       3 ack, 4 connect_error
 *   e.g.  `42["message:new",{...}]`   `4213["room:enter",{...}]` (ack id 13)   `4313[{"ok":true}]`
 */
export const PING_INTERVAL_MS = 20_000;
export const PING_TIMEOUT_MS = 20_000;
export const MAX_PAYLOAD_BYTES = 16 * 1024;

export const openPacket = (sid: string) =>
  `0${JSON.stringify({ sid, upgrades: [], pingInterval: PING_INTERVAL_MS, pingTimeout: PING_TIMEOUT_MS, maxPayload: MAX_PAYLOAD_BYTES })}`;

export const PING = "2";
export const PONG = "3";

export const connectedPacket = (sid: string) => `40${JSON.stringify({ sid })}`;
export const connectErrorPacket = (message: string) => `44${JSON.stringify({ message })}`;
export const eventPacket = (event: string, args: unknown[]) => `42${JSON.stringify([event, ...args])}`;
export const ackPacket = (id: number, args: unknown[]) => `43${id}${JSON.stringify(args)}`;

export type ClientPacket =
  | { kind: "pong" }
  | { kind: "ping" }
  | { kind: "close" }
  | { kind: "connect"; auth: unknown }
  | { kind: "disconnect" }
  | { kind: "event"; id: number | null; event: string; args: unknown[] }
  | { kind: "ack" }
  | { kind: "unsupported" }
  | { kind: "invalid" };

/** Parses one text frame from the client. Never throws. */
export function parseClientFrame(frame: string): ClientPacket {
  const engineType = frame[0];
  if (engineType === "3") return { kind: "pong" };
  if (engineType === "2") return { kind: "ping" };
  if (engineType === "1") return { kind: "close" };
  if (engineType === "6") return { kind: "ack" }; // noop
  if (engineType !== "4") return { kind: "invalid" };

  const sioType = frame[1];
  let i = 2;
  if (sioType === "5" || sioType === "6") return { kind: "unsupported" }; // binary packets

  // Namespace prefix: only the default namespace "/" is served ("/," or none).
  if (frame[i] === "/") {
    const comma = frame.indexOf(",", i);
    const ns = frame.slice(i, comma === -1 ? undefined : comma);
    if (ns !== "/") return { kind: "unsupported" };
    i = comma === -1 ? frame.length : comma + 1;
  }

  if (sioType === "0") {
    const raw = frame.slice(i);
    if (!raw) return { kind: "connect", auth: undefined };
    try {
      return { kind: "connect", auth: JSON.parse(raw) };
    } catch {
      return { kind: "invalid" };
    }
  }
  if (sioType === "1") return { kind: "disconnect" };
  if (sioType === "3") return { kind: "ack" };
  if (sioType !== "2") return { kind: "invalid" };

  let id: number | null = null;
  const digits = /^\d+/.exec(frame.slice(i));
  if (digits) {
    id = Number(digits[0]);
    i += digits[0].length;
    if (!Number.isSafeInteger(id)) return { kind: "invalid" };
  }
  try {
    const data = JSON.parse(frame.slice(i));
    if (!Array.isArray(data) || typeof data[0] !== "string") return { kind: "invalid" };
    return { kind: "event", id, event: data[0], args: data.slice(1) };
  } catch {
    return { kind: "invalid" };
  }
}
