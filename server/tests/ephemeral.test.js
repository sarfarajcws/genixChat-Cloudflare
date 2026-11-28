/**
 * Ephemerality end to end: lifetimes, server-authoritative expiry, settings changes,
 * empty-room grace period, restart destruction, memory guard, and zero DB persistence.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { ApiClient, prisma, sleep, startServer } from "./helpers.js";
import { createContext } from "./fixtures.js";

const ctx = createContext();
before(ctx.start);
after(ctx.stop);

const { runtimeManager } = await import("../src/realtime/runtime/RoomRuntimeManager.js");

async function withRuntimeOptions(options, fn) {
  const previous = { ...runtimeManager.options };
  runtimeManager.configure(options);
  try {
    return await fn();
  } finally {
    runtimeManager.configure(previous);
  }
}

describe("message lifetimes", () => {
  test("room creation accepts until-everyone-leaves, 5 min, 1 h, 24 h and custom; rejects out-of-range", async () => {
    const c = await ctx.user();
    for (const ttl of [null, 300, 3600, 86_400, 60, 900, 604_800]) {
      const r = await c.post("/api/rooms", { name: `ttl ${ttl}`, maxUsers: 3, password: "111111", messageTtlSeconds: ttl });
      assert.equal(r.status, 201, `${ttl}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.room.messageTtlSeconds, ttl);
    }
    for (const ttl of [59, 604_801, "300", 1.5, -1]) {
      const r = await c.post("/api/rooms", { name: "bad", maxUsers: 3, password: "111111", messageTtlSeconds: ttl });
      assert.equal(r.status, 400, `${ttl}`);
    }
  });

  for (const [label, ttl] of [
    ["5 minutes", 300],
    ["1 hour", 3600],
    ["24 hours", 86_400],
    ["custom 10 minutes", 600],
  ]) {
    test(`${label}: server sets expiresAt, expires it, notifies clients, removes it from search`, async () => {
      const { admin, room } = await ctx.room({ messageTtlSeconds: ttl });
      const bob = await ctx.member(room);
      const a = await ctx.enter(admin, room);
      const b = await ctx.enter(bob, room);

      // A client-supplied expiry is ignored: the server is authoritative.
      const sent = await b.emit("message:send", { code: room.code, text: `ephemeral ${ttl}`, expiresAt: "2999-01-01T00:00:00Z" });
      const m = sent.message;
      assert.equal(Date.parse(m.expiresAt) - Date.parse(m.createdAt), ttl * 1000);

      const runtime = runtimeManager.get(room.id);
      assert.equal(runtime.nextExpiryAt, Date.parse(m.expiresAt), "one room timer armed for the head message");
      assert.deepEqual(runtime.sweep(Date.parse(m.expiresAt) - 1), [], "not before its time");
      assert.deepEqual(runtime.sweep(Date.parse(m.expiresAt)), [m.id]);

      const ev = await a.waitFor("message:expired", (p) => p.ids.includes(m.id));
      assert.equal(ev.reason, "expired");
      assert.equal((await b.emit("message:search", { code: room.code, query: "ephemeral" })).results.length, 0);
      const snap = await a.enter(room.code);
      assert.equal(snap.messages.some((x) => x.id === m.id), false);
    });
  }

  test("admin changes the lifetime: live runtime updated, clients told, existing messages capped", async () => {
    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    const a = await ctx.enter(admin, room);
    const b = await ctx.enter(bob, room);
    const before = (await b.emit("message:send", { code: room.code, text: "sent before the change" })).message;
    assert.equal(before.expiresAt, null);

    assert.equal((await bob.request("PATCH", `/api/rooms/${room.code}`, { messageTtlSeconds: 300 })).body.error.code, "NOT_ADMIN");
    const r = await admin.request("PATCH", `/api/rooms/${room.code}`, { messageTtlSeconds: 300 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.room.messageTtlSeconds, 300);

    const settings = await b.waitFor("room:settings", (p) => p.room.messageTtlSeconds === 300);
    assert.equal(settings.room.inviteOnly, false);
    await b.waitFor("message:new", (p) => p.message.event === "settings");

    const runtime = runtimeManager.get(room.id);
    const capped = runtime.getMessage(before.id);
    assert.equal(capped.expiresAt, Date.parse(before.createdAt) + 300_000, "existing message now expires within 5 minutes");
    const after = (await b.emit("message:send", { code: room.code, text: "after" })).message;
    assert.ok(after.expiresAt);
    assert.ok(a);
  });
});

describe("empty-room lifecycle", () => {
  test("15 s grace (configurable): refresh keeps the chat; nobody returning destroys it", async () => {
    await withRuntimeOptions({ emptyRoomGraceMs: 400 }, async () => {
      const { admin, room } = await ctx.room({ messageTtlSeconds: 86_400 });
      let a = await ctx.enter(admin, room);
      await a.emit("message:send", { code: room.code, text: "survives a refresh" });
      a.disconnect(); // last user leaves (e.g. page refresh)
      await sleep(100);
      const runtime = runtimeManager.get(room.id);
      assert.ok(runtime, "runtime kept during grace");
      assert.equal(runtime.inGrace, true);
      assert.equal(runtime.onlineCount, 0);

      a = await ctx.enter(admin, room); // reconnect within the grace period
      assert.deepEqual(a.snapshot.messages.filter((m) => m.type === "user").map((m) => m.text), ["survives a refresh"]);
      assert.equal(runtime.inGrace, false);

      a.disconnect();
      await sleep(600); // grace elapses with nobody back
      assert.equal(runtimeManager.get(room.id), undefined, "runtime disposed");
      a = await ctx.enter(admin, room);
      assert.equal(a.snapshot.messages.filter((m) => m.type === "user").length, 0, "24 h lifetime does not outlive an empty room");
      a.disconnect();
    });
  });

  test("the grace period defaults to 15 seconds", async () => {
    const { env } = await import("../src/config/env.js");
    const { spawnSync } = await import("node:child_process");
    const out = spawnSync(process.execPath, ["--input-type=module", "-e", 'const {env}=await import("./src/config/env.js");console.log(env.runtime.emptyRoomGraceMs)'], {
      cwd: new URL("..", import.meta.url).pathname,
      env: { ...process.env, EMPTY_ROOM_GRACE_MS: "" , NODE_ENV: "test" },
      encoding: "utf8",
    });
    assert.equal(out.stdout.trim(), "15000");
    assert.equal(env.runtime.emptyRoomGraceMs, 0, "this suite runs with 0 for the V2 zero-online assertions");
  });

  test("server restart destroys every active conversation", async () => {
    const { admin, room } = await ctx.room({ messageTtlSeconds: 86_400 });
    const a = await ctx.enter(admin, room);
    await a.emit("message:send", { code: room.code, text: "before restart" });
    assert.ok(runtimeManager.totalMessageCount() > 0);

    await ctx.server.stop(); // io.close() → runtimeManager.disposeAll()
    assert.equal(runtimeManager.roomCount(), 0);
    assert.equal(runtimeManager.totalMessageCount(), 0);

    ctx.server = await startServer();
    const again = new ApiClient(ctx.server.baseUrl);
    again.cookie = admin.cookie;
    ctx.clients.push(again);
    const s = await again.connect();
    const snap = await s.enter(room.code);
    assert.equal(snap.ok, true);
    assert.equal(snap.messages.filter((m) => m.type === "user").length, 0);
    assert.equal(snap.room.name, "Test room", "room metadata survives");
    s.disconnect();
  });

  test("memory guard: oldest runtime messages dropped beyond MESSAGE_RUNTIME_MAX_PER_ROOM, clients notified", async () => {
    await withRuntimeOptions({ maxMessagesPerRoom: 30 }, async () => {
      const { admin, room } = await ctx.room();
      const bob = await ctx.member(room);
      const a = await ctx.enter(admin, room);
      const b = await ctx.enter(bob, room);
      const first = (await a.emit("message:send", { code: room.code, text: "m0" })).message;
      for (let i = 1; i < 36; i++) await (i % 2 ? b : a).emit("message:send", { code: room.code, text: `m${i}` });
      const ev = await b.waitFor("message:expired", (p) => p.reason === "memory" && p.ids.includes(first.id));
      assert.ok(ev);
      const runtime = runtimeManager.get(room.id);
      assert.equal(runtime.messageCount, 30);
      const snap = await a.enter(room.code);
      assert.equal(snap.messages.at(-1).text, "m35", "newest kept");
    });
  });
});

describe("no persistence", () => {
  test("no message-like table exists and message content never reaches any database column", async () => {
    const tables = await prisma.$queryRaw`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`;
    assert.equal(tables.some((t) => /message|chat|conversation|reaction|typing|history/i.test(t.table_name)), false);

    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    const a = await ctx.enter(admin, room);
    const b = await ctx.enter(bob, room);
    const marker = `needle${Date.now()}`;
    const m = (await a.emit("message:send", { code: room.code, text: `${marker} original` })).message;
    await b.emit("message:send", { code: room.code, text: `${marker} reply`, replyToId: m.id });
    await a.emit("message:edit", { code: room.code, messageId: m.id, text: `${marker} edited` });
    await b.emit("reaction:toggle", { code: room.code, messageId: m.id, emoji: "🔥" });
    await b.emit("typing:set", { code: room.code, isTyping: true });
    await b.emit("message:search", { code: room.code, query: marker });

    // Scan every textual/binary column of every table for the marker.
    const columns = await prisma.$queryRaw`
      SELECT table_name, column_name, data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type IN ('text', 'character varying', 'character', 'bytea')`;
    for (const { table_name, column_name, data_type } of columns) {
      const expr = data_type === "bytea" ? `encode("${column_name}", 'escape')` : `"${column_name}"`;
      const [{ n }] = await prisma.$queryRawUnsafe(`SELECT count(*)::int AS n FROM "${table_name}" WHERE ${expr} LIKE $1`, `%${marker}%`);
      assert.equal(n, 0, `${table_name}.${column_name} must not contain message content`);
    }
  });
});
