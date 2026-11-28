import assert from "node:assert/strict";
import zlib from "node:zlib";
import { ApiClient, prisma, startServer } from "./helpers.js";

/** Per-file test context: one server, tracked clients, room helpers. */
export function createContext() {
  const ctx = { server: null, clients: [] };

  ctx.start = async () => {
    ctx.server = await startServer();
  };
  ctx.stop = async () => {
    ctx.clients.forEach((c) => c.closeAll());
    await ctx.server.stop();
    await prisma.$disconnect();
  };
  ctx.client = () => {
    const c = new ApiClient(ctx.server.baseUrl);
    ctx.clients.push(c);
    return c;
  };
  ctx.user = async () => {
    const c = ctx.client();
    await c.signupAndLogin();
    return c;
  };
  /** Admin + room. opts: { name, maxUsers, password, inviteOnly, messageTtlSeconds } */
  ctx.room = async (opts = {}) => {
    const admin = await ctx.user();
    const body = { name: opts.name ?? "Test room", maxUsers: opts.maxUsers ?? 10 };
    if (!opts.inviteOnly || opts.password) body.password = opts.password ?? "123456";
    if (opts.inviteOnly) body.inviteOnly = true;
    if (opts.messageTtlSeconds !== undefined) body.messageTtlSeconds = opts.messageTtlSeconds;
    const res = await admin.post("/api/rooms", body);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return { admin, room: res.body.room };
  };
  ctx.member = async (room, password = "123456") => {
    const c = await ctx.user();
    const res = await c.post("/api/rooms/join", { code: room.code, password });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return c;
  };
  /** Connects a socket and enters the room. */
  ctx.enter = async (client, room) => {
    const s = await client.connect();
    const snap = await s.enter(room.code);
    assert.equal(snap.ok, true, JSON.stringify(snap));
    s.snapshot = snap;
    return s;
  };
  return ctx;
}

/** A valid, tiny PNG (width x height, solid color), built from scratch. */
export function makePng(width = 2, height = 2) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x40)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Raw request helper for non-JSON bodies. */
export async function rawRequest(client, method, path, body, headers = {}) {
  const res = await fetch(client.baseUrl + path, {
    method,
    headers: { "x-genix-client": "web", ...(client.cookie ? { cookie: client.cookie } : {}), ...headers },
    body,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  try {
    json = JSON.parse(buf.toString("utf8"));
  } catch {
    /* binary */
  }
  return { status: res.status, headers: res.headers, body: json, raw: buf };
}
