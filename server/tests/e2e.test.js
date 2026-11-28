import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { ApiClient, prisma, sleep, startServer, uniqueName } from "./helpers.js";

let server;
const clients = [];
const newClient = () => {
  const c = new ApiClient(server.baseUrl);
  clients.push(c);
  return c;
};

async function userWithRoom(opts = {}) {
  const admin = newClient();
  await admin.signupAndLogin();
  const res = await admin.post("/api/rooms", {
    name: opts.name ?? "Test room",
    maxUsers: opts.maxUsers ?? 10,
    password: opts.password ?? "123456",
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { admin, room: res.body.room, password: opts.password ?? "123456" };
}

async function memberOf(room, password = "123456") {
  const c = newClient();
  await c.signupAndLogin();
  const res = await c.post("/api/rooms/join", { code: room.code, password });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return c;
}

before(async () => {
  server = await startServer();
});

after(async () => {
  clients.forEach((c) => c.closeAll());
  await server.stop();
  await prisma.$disconnect();
});

describe("auth", () => {
  test("signup → login → me → logout", async () => {
    const c = newClient();
    const username = uniqueName("Alice");

    const bad = await c.post("/api/auth/signup", { username, password: "short", confirmPassword: "short" });
    assert.equal(bad.status, 400);

    const mismatch = await c.post("/api/auth/signup", { username, password: "longenough1", confirmPassword: "different1" });
    assert.equal(mismatch.status, 400);
    assert.ok(mismatch.body.error.details.fields.confirmPassword);

    const s = await c.post("/api/auth/signup", { username, password: "longenough1", confirmPassword: "longenough1" });
    assert.equal(s.status, 201);
    assert.equal(c.cookie, "", "signup must not create a session");

    const dup = await c.post("/api/auth/signup", {
      username: username.toLowerCase(),
      password: "longenough1",
      confirmPassword: "longenough1",
    });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, "USERNAME_TAKEN");

    const wrong = await c.post("/api/auth/login", { username, password: "nope-nope-1" });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body.error.code, "INVALID_CREDENTIALS");

    const unknown = await c.post("/api/auth/login", { username: uniqueName("ghost"), password: "nope-nope-1" });
    assert.equal(unknown.body.error.code, "INVALID_CREDENTIALS");

    const ok = await c.post("/api/auth/login", { username: username.toUpperCase(), password: "longenough1" });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.username, username);
    assert.ok(c.cookie.startsWith("genix_session="));

    const me = await c.get("/api/auth/me");
    assert.equal(me.status, 200);
    assert.equal(me.body.user.username, username);
    assert.equal(me.body.user.passwordHash, undefined);

    const out = await c.post("/api/auth/logout");
    assert.equal(out.status, 204);
    assert.equal(c.cookie, "");
    assert.equal((await c.get("/api/auth/me")).status, 401);
  });

  test("protected routes and sockets require a session", async () => {
    const c = newClient();
    assert.equal((await c.get("/api/rooms")).status, 401);
    await assert.rejects(() => c.connect(), /UNAUTHORIZED/);
  });

  test("forged cookie is rejected", async () => {
    const c = newClient();
    c.cookie = "genix_session=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.bad";
    assert.equal((await c.get("/api/rooms")).status, 401);
  });

  test("cross-site origins are rejected for writes", async () => {
    const res = await fetch(server.baseUrl + "/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ username: "x", password: "y" }),
    });
    assert.equal(res.status, 403);
  });
});

describe("rooms", () => {
  test("create → auto-join as admin → leave → rejoin regains admin", async () => {
    const { admin, room } = await userWithRoom({ name: "Launch crew", maxUsers: 5 });
    assert.match(room.code, /^\d{6}$/);
    assert.equal(room.isAdmin, true);
    assert.equal(room.memberCount, 1);
    assert.equal(room.passwordHash, undefined);

    let list = await admin.get("/api/rooms");
    assert.equal(list.body.rooms.length, 1);
    assert.equal(list.body.rooms[0].name, "Launch crew");

    const stored = await prisma.room.findUnique({ where: { code: room.code } });
    assert.notEqual(stored.passwordHash, "123456");
    assert.ok(stored.passwordHash.startsWith("$argon2id$"));

    assert.equal((await admin.post(`/api/rooms/${room.code}/leave`)).status, 204);
    list = await admin.get("/api/rooms");
    assert.equal(list.body.rooms.length, 0);
    assert.equal((await admin.get(`/api/rooms/${room.code}`)).body.error.code, "NOT_MEMBER");

    // Room still exists; ownership never transferred.
    const member = await memberOf(room);
    const details = await member.get(`/api/rooms/${room.code}`);
    assert.equal(details.body.room.isAdmin, false);
    assert.equal(details.body.room.adminPresent, false);
    // A non-admin can't act as admin while the admin is away.
    const kickAttempt = await member.post(`/api/rooms/${room.code}/members/${admin.user.id}/kick`);
    assert.equal(kickAttempt.status, 403);

    const rejoin = await admin.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(rejoin.status, 201);
    assert.equal(rejoin.body.room.isAdmin, true);
  });

  test("validation: room password must be exactly 6 digits, capacity must be a valid whole number", async () => {
    const c = newClient();
    await c.signupAndLogin();
    for (const password of ["12345", "1234567", "12a456", "", "abcdef"]) {
      const r = await c.post("/api/rooms", { name: "x", maxUsers: 4, password });
      assert.equal(r.status, 400, `password ${password}`);
    }
    assert.equal((await c.post("/api/rooms", { name: "x", maxUsers: 1, password: "111111" })).status, 400);
    for (const maxUsers of [0, -5, 1.5, "abc", "", null, 2_147_483_648]) {
      const r = await c.post("/api/rooms", { name: "x", maxUsers, password: "111111" });
      assert.equal(r.status, 400, `maxUsers ${JSON.stringify(maxUsers)}`);
    }
    assert.equal((await c.post("/api/rooms", { name: "   ", maxUsers: 5, password: "111111" })).status, 400);
    // Client cannot choose the Room ID.
    const r = await c.post("/api/rooms", { name: "x", maxUsers: 4, password: "111111", code: "000001" });
    assert.equal(r.status, 201);
    assert.notEqual(r.body.room.code, "000001");
  });

  test("capacity has no product maximum: creator can choose more than 500", async () => {
    const c = newClient();
    await c.signupAndLogin();
    for (const maxUsers of [501, 1_000, 1_000_000, 2_147_483_647]) {
      const r = await c.post("/api/rooms", { name: `Big ${maxUsers}`, maxUsers, password: "111111" });
      assert.equal(r.status, 201, `maxUsers ${maxUsers}: ${JSON.stringify(r.body)}`);
      assert.equal(r.body.room.maxUsers, maxUsers);
      const stored = await prisma.room.findUnique({ where: { code: r.body.room.code } });
      assert.equal(stored.maxUsers, maxUsers);
    }
  });

  test("capacity above 500 is enforced exactly (unique users, admin seat reserved)", async () => {
    const { admin, room } = await userWithRoom({ name: "Town hall", maxUsers: 501 });
    // Seed 499 other members directly (fast), then fill and overflow through the real API.
    const seeded = Array.from({ length: 499 }, (_, i) => ({
      username: `seed_${room.code}_${i}`,
      usernameNormalized: `seed_${room.code}_${i}`,
      passwordHash: "x",
    }));
    await prisma.user.createMany({ data: seeded });
    const ids = await prisma.user.findMany({
      where: { usernameNormalized: { startsWith: `seed_${room.code}_` } },
      select: { id: true },
    });
    await prisma.roomMember.createMany({ data: ids.map(({ id }) => ({ roomId: room.id, userId: id })) });

    const last = await memberOf(room); // 500th non-admin member: allowed
    assert.equal((await last.get(`/api/rooms/${room.code}`)).status, 200);

    const overflow = newClient();
    await overflow.signupAndLogin();
    const full = await overflow.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(full.body.error.code, "ROOM_FULL", "501 unique users = full");
    assert.equal(await prisma.roomMember.count({ where: { roomId: room.id } }), 501);

    // A member re-joining from another device doesn't take a second seat.
    const again = await last.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.ok([200, 201].includes(again.status), JSON.stringify(again.body));
    assert.equal(await prisma.roomMember.count({ where: { roomId: room.id } }), 501);

    // Admin can leave and still get back into the full room, as admin.
    assert.equal((await admin.post(`/api/rooms/${room.code}/leave`)).status, 204);
    assert.equal((await overflow.post("/api/rooms/join", { code: room.code, password: "123456" })).body.error.code, "ROOM_FULL");
    const back = await admin.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(back.status, 201);
    assert.equal(back.body.room.isAdmin, true);

    await prisma.user.deleteMany({ where: { usernameNormalized: { startsWith: `seed_${room.code}_` } } });
  });

  test("admin can rejoin and regain admin while other members fill the room", async () => {
    const { admin, room } = await userWithRoom({ maxUsers: 3 });
    assert.equal((await admin.post(`/api/rooms/${room.code}/leave`)).status, 204);
    const bob = await memberOf(room);
    await memberOf(room);
    const bobSocket = await bob.connect();
    await bobSocket.enter(room.code);

    const outsider = newClient();
    await outsider.signupAndLogin();
    const rejected = await outsider.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(rejected.body.error.code, "ROOM_FULL", "non-admin seats are taken");

    const back = await admin.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(back.status, 201, JSON.stringify(back.body));
    assert.equal(back.body.room.isAdmin, true);
    assert.equal(await prisma.roomMember.count({ where: { roomId: room.id } }), 3);
    const stored = await prisma.room.findUnique({ where: { id: room.id } });
    assert.equal(stored.ownerId, admin.user.id, "ownership never transferred");

    // Admin tools work again.
    const members = await bob.get(`/api/rooms/${room.code}`);
    assert.equal(members.body.room.adminPresent, true);
    await bobSocket.waitFor("room:members", (p) => p.members.some((m) => m.userId === admin.user.id && m.isAdmin));
  });

  test("join errors: not found, invalid password, full, banned", async () => {
    const { admin, room } = await userWithRoom({ maxUsers: 3 });
    const c = newClient();
    await c.signupAndLogin();

    let r = await c.post("/api/rooms/join", { code: room.code === "999999" ? "999998" : "999999", password: "123456" });
    // (a random code could exist in a shared DB; either way it must not join with a wrong password)
    assert.ok(["ROOM_NOT_FOUND", "INVALID_ROOM_PASSWORD"].includes(r.body.error.code));

    r = await c.post("/api/rooms/join", { code: room.code, password: "654321" });
    assert.equal(r.status, 401);
    assert.equal(r.body.error.code, "INVALID_ROOM_PASSWORD");

    r = await c.post("/api/rooms/join", { code: "12a", password: "123456" });
    assert.equal(r.status, 400);

    const m1 = await memberOf(room);
    await memberOf(room); // admin + 2 = 3 = full

    const extra = newClient();
    await extra.signupAndLogin();
    r = await extra.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, "ROOM_FULL");

    // Joining again as an existing member is idempotent, never exceeds capacity.
    r = await m1.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(r.status, 200);
    assert.equal(r.body.alreadyMember, true);

    // Admin seat is reserved: admin leaves, room stays "full" for others, admin can return.
    await admin.post(`/api/rooms/${room.code}/leave`);
    r = await extra.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(r.body.error.code, "ROOM_FULL");
    r = await admin.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(r.status, 201);

    // Banned
    await admin.post(`/api/rooms/${room.code}/members/${m1.user.id}/ban`);
    r = await m1.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, "BANNED");
  });

  test("concurrent joins cannot exceed capacity", async () => {
    const { room } = await userWithRoom({ maxUsers: 3 });
    const joiners = await Promise.all(
      Array.from({ length: 6 }, async () => {
        const c = newClient();
        await c.signupAndLogin();
        return c;
      }),
    );
    const results = await Promise.all(joiners.map((c) => c.post("/api/rooms/join", { code: room.code, password: "123456" })));
    assert.equal(results.filter((r) => r.status === 201).length, 2);
    assert.equal(await prisma.roomMember.count({ where: { roomId: room.id } }), 3);
  });
});

describe("admin", () => {
  test("kick → removed from Home + realtime → can rejoin", async () => {
    const { admin, room } = await userWithRoom();
    const bob = await memberOf(room);
    const adminSock = await admin.connect();
    const bobSock = await bob.connect();
    assert.equal((await adminSock.enter(room.code)).ok, true);
    assert.equal((await bobSock.enter(room.code)).ok, true);

    // Non-admin cannot kick
    const nope = await bob.post(`/api/rooms/${room.code}/members/${admin.user.id}/kick`);
    assert.equal(nope.body.error.code, "NOT_ADMIN");
    // Admin cannot kick themselves
    const self = await admin.post(`/api/rooms/${room.code}/members/${admin.user.id}/kick`);
    assert.equal(self.status, 400);

    assert.equal((await admin.post(`/api/rooms/${room.code}/members/${bob.user.id}/kick`)).status, 204);
    const removed = await bobSock.waitFor("room:removed");
    assert.equal(removed.reason, "kicked");
    await adminSock.waitFor("message:new", (p) => p.message.event === "kick");

    assert.equal((await bob.get("/api/rooms")).body.rooms.length, 0);
    // Kicked socket can no longer send
    const send = await bobSock.emit("message:send", { code: room.code, text: "still here?" });
    assert.equal(send.ok, false);
    assert.equal(send.error.code, "NOT_MEMBER");

    const again = await bob.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(again.status, 201);
  });

  test("ban → rejected join → listed → unban → rejoin", async () => {
    const { admin, room } = await userWithRoom();
    const eve = await memberOf(room);
    const eveSock = await eve.connect();
    await eveSock.enter(room.code);
    const adminSock = await admin.connect();
    await adminSock.enter(room.code);

    assert.equal((await eve.get(`/api/rooms/${room.code}/bans`)).body.error.code, "NOT_ADMIN");

    assert.equal((await admin.post(`/api/rooms/${room.code}/members/${eve.user.id}/ban`)).status, 204);
    assert.equal((await eveSock.waitFor("room:removed")).reason, "banned");
    await adminSock.waitFor("room:bans-changed");

    assert.equal((await eve.get("/api/rooms")).body.rooms.length, 0);
    assert.equal((await eve.get(`/api/rooms/${room.code}`)).body.error.code, "BANNED");
    const enter = await eveSock.enter(room.code);
    assert.equal(enter.error.code, "BANNED");

    const bans = await admin.get(`/api/rooms/${room.code}/bans`);
    assert.deepEqual(bans.body.bans.map((b) => b.username), [eve.user.username]);

    const rejected = await eve.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(rejected.body.error.code, "BANNED");

    assert.equal((await eve.del(`/api/rooms/${room.code}/bans/${eve.user.id}`)).status, 403);
    assert.equal((await admin.del(`/api/rooms/${room.code}/bans/${eve.user.id}`)).status, 204);
    await adminSock.waitFor("message:new", (p) => p.message.event === "unban");
    assert.equal((await admin.get(`/api/rooms/${room.code}/bans`)).body.bans.length, 0);

    const ok = await eve.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(ok.status, 201);
  });

  test("clear chat is admin-only and broadcast", async () => {
    const { admin, room } = await userWithRoom();
    const bob = await memberOf(room);
    const a = await admin.connect();
    const b = await bob.connect();
    await a.enter(room.code);
    await b.enter(room.code);
    await b.emit("message:send", { code: room.code, text: "hello" });

    const denied = await b.emit("chat:clear", { code: room.code });
    assert.equal(denied.error.code, "NOT_ADMIN");

    assert.equal((await a.emit("chat:clear", { code: room.code })).ok, true);
    await b.waitFor("chat:cleared");
    const snap = await (await bob.connect()).enter(room.code);
    assert.deepEqual(
      snap.messages.map((m) => m.event ?? "user"),
      ["clear"],
      "only the 'cleared' notice remains",
    );
  });

  test("delete room notifies everyone and removes data", async () => {
    const { admin, room } = await userWithRoom();
    const bob = await memberOf(room);
    const carol = await memberOf(room);
    const bobSock = await bob.connect();
    await bobSock.enter(room.code);
    const carolHome = await carol.connect(); // on Home, not in the room

    assert.equal((await bob.del(`/api/rooms/${room.code}`)).body.error.code, "NOT_ADMIN");
    assert.equal((await admin.del(`/api/rooms/${room.code}`)).status, 204);

    assert.equal((await bobSock.waitFor("room:deleted")).code, room.code);
    await carolHome.waitFor("room:deleted");
    assert.equal(await prisma.room.count({ where: { id: room.id } }), 0);
    assert.equal(await prisma.roomMember.count({ where: { roomId: room.id } }), 0);
    assert.equal((await bob.get("/api/rooms")).body.rooms.length, 0);
    assert.equal((await bob.post("/api/rooms/join", { code: room.code, password: "123456" })).body.error.code, "ROOM_NOT_FOUND");
  });
});

describe("realtime", () => {
  test("messaging, timestamps, server-side identity, typing, presence", async () => {
    const { admin, room } = await userWithRoom();
    const bob = await memberOf(room);
    const a = await admin.connect();
    const b = await bob.connect();

    const snapA = await a.enter(room.code);
    assert.equal(snapA.ok, true);
    assert.equal(snapA.room.isAdmin, true);
    assert.equal(snapA.room.onlineCount, 1);

    const snapB = await b.enter(room.code);
    assert.equal(snapB.room.onlineCount, 2);
    assert.equal(snapB.room.isAdmin, false);
    const presence = await a.waitFor("room:presence", (p) => p.onlineCount === 2);
    assert.ok(presence.onlineUserIds.includes(bob.user.id));

    // Typing
    await b.emit("typing:set", { code: room.code, isTyping: true });
    const typing = await a.waitFor("typing:update", (p) => p.typing.length === 1);
    assert.equal(typing.typing[0].username, bob.user.username);

    // Spoofed identity fields are ignored
    const sent = await b.emit("message:send", {
      code: room.code,
      text: "hi https://example.com",
      userId: admin.user.id,
      username: "admin",
      clientId: "c1",
    });
    assert.equal(sent.ok, true);
    const got = await a.waitFor("message:new", (p) => p.message.type === "user");
    assert.equal(got.message.userId, bob.user.id);
    assert.equal(got.message.username, bob.user.username);
    assert.equal(got.message.text, "hi https://example.com");
    assert.ok(!Number.isNaN(Date.parse(got.message.createdAt)));
    await a.waitFor("typing:update", (p) => p.typing.length === 0); // sending clears typing

    // Validation
    assert.equal((await b.emit("message:send", { code: room.code, text: "   " })).ok, false);
    assert.equal((await b.emit("message:send", { code: room.code, text: "x".repeat(2001) })).ok, false);
    assert.equal((await b.emit("message:send", { code: "000000", text: "hi" })).error.code, "NOT_MEMBER");

    // Leaving marks offline for others
    b.disconnect();
    const after = await a.waitFor("room:presence", (p) => p.onlineCount === 1);
    assert.deepEqual(after.onlineUserIds, [admin.user.id]);
    await a.waitFor("message:new", (p) => p.message.event === "offline");
  });

  test("non-members cannot enter or send", async () => {
    const { room } = await userWithRoom();
    const outsider = newClient();
    await outsider.signupAndLogin();
    const s = await outsider.connect();
    const enter = await s.enter(room.code);
    assert.equal(enter.ok, false);
    assert.equal(enter.error.code, "NOT_MEMBER");
    const send = await s.emit("message:send", { code: room.code, text: "hi" });
    assert.equal(send.error.code, "NOT_MEMBER");
  });

  test("multiple devices count as one user; offline only after the last device leaves", async () => {
    const { admin, room } = await userWithRoom({ maxUsers: 2 });
    const bob = await memberOf(room);
    const watcher = await admin.connect();
    await watcher.enter(room.code);

    const laptop = await bob.connect();
    const phone = await bob.connect();
    await laptop.enter(room.code);
    const snap = await phone.enter(room.code);
    assert.equal(snap.room.onlineCount, 2, "admin + bob (2 devices) = 2 users");

    // A message from one device reaches the user's other device too.
    await laptop.emit("message:send", { code: room.code, text: "from laptop" });
    await phone.waitFor("message:new", (p) => p.message.text === "from laptop");

    watcher.clearEvents();
    laptop.disconnect();
    await sleep(150);
    assert.equal(
      watcher.events.some((e) => e.event === "message:new" && e.payload.message.event === "offline"),
      false,
      "bob still online on phone",
    );
    phone.disconnect();
    await watcher.waitFor("message:new", (p) => p.message.event === "offline");

    // Capacity counts unique users: room of 2 is full with admin + bob regardless of devices.
    const extra = newClient();
    await extra.signupAndLogin();
    const full = await extra.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(full.body.error.code, "ROOM_FULL");
  });

  test("no message-count limit: more than 300 messages are all kept, then destroyed at zero online", async () => {
    const SENDERS = 17;
    const PER_SENDER = 19; // stays under the per-user rate limit (20 per window); total 323 > 300
    const TOTAL = SENDERS * PER_SENDER;
    const { admin, room } = await userWithRoom({ maxUsers: SENDERS + 2 });
    const watcher = await admin.connect();
    await watcher.enter(room.code);

    const senders = [];
    for (let i = 0; i < SENDERS; i++) {
      const member = await memberOf(room);
      const socket = await member.connect();
      await socket.enter(room.code);
      senders.push(socket);
    }

    for (let n = 0; n < PER_SENDER; n++) {
      for (let i = 0; i < SENDERS; i++) {
        const reply = await senders[i].emit("message:send", { code: room.code, text: `msg ${n * SENDERS + i}` });
        assert.equal(reply.ok, true, JSON.stringify(reply));
      }
    }

    const { messageStore } = await import("../src/realtime/messageStore.js");
    const userMessages = () => messageStore.list(room.id).filter((m) => m.type === "user");
    assert.equal(userMessages().length, TOTAL, "every message kept");
    assert.equal(userMessages()[0].text, "msg 0", "oldest message not dropped");
    assert.equal(userMessages().at(-1).text, `msg ${TOTAL - 1}`);

    // A newly opened device receives the complete live conversation.
    const secondDevice = await admin.connect();
    const snap = await secondDevice.enter(room.code);
    const texts = snap.messages.filter((m) => m.type === "user").map((m) => m.text);
    assert.equal(texts.length, TOTAL);
    assert.deepEqual(texts.slice(0, 3), ["msg 0", "msg 1", "msg 2"]);

    // Still nothing in the database.
    const tables = await prisma.$queryRaw`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`;
    assert.equal(tables.some((t) => /message/i.test(t.table_name)), false);

    // Zero online users destroys all of them.
    watcher.disconnect();
    secondDevice.disconnect();
    senders.forEach((s) => s.disconnect());
    await sleep(200);
    assert.equal(messageStore.size(room.id), 0, "all messages destroyed at zero online");
    const reopen = await admin.connect();
    const after = await reopen.enter(room.code);
    assert.equal(after.messages.filter((m) => m.type === "user").length, 0);
    reopen.disconnect();
  });

  test("zero online users destroys the chat; room remains", async () => {
    const { admin, room } = await userWithRoom();
    const bob = await memberOf(room);
    const a = await admin.connect();
    const b = await bob.connect();
    await a.enter(room.code);
    await b.enter(room.code);
    await a.emit("message:send", { code: room.code, text: "secret 1" });
    await b.emit("message:send", { code: room.code, text: "secret 2" });

    const { messageStore } = await import("../src/realtime/messageStore.js");
    assert.ok(messageStore.size(room.id) >= 2);

    a.disconnect();
    await sleep(50);
    assert.ok(messageStore.size(room.id) >= 2, "one user still online keeps messages");
    b.disconnect();
    await sleep(100);
    assert.equal(messageStore.size(room.id), 0, "messages destroyed at zero online");

    const a2 = await admin.connect();
    const snap = await a2.enter(room.code);
    assert.equal(snap.ok, true);
    assert.equal(snap.room.name, "Test room");
    assert.equal(snap.messages.filter((m) => m.type === "user").length, 0);
  });

  test("leaving via room:exit (navigating away) also counts toward zero", async () => {
    const { admin, room } = await userWithRoom();
    const a = await admin.connect();
    await a.enter(room.code);
    await a.emit("message:send", { code: room.code, text: "brb" });
    await a.emit("room:exit", { code: room.code });
    const { messageStore } = await import("../src/realtime/messageStore.js");
    assert.equal(messageStore.size(room.id), 0);
  });

  test("membership leave from one device removes all devices", async () => {
    const { admin, room } = await userWithRoom();
    const bob = await memberOf(room);
    const watcher = await admin.connect();
    await watcher.enter(room.code);
    const d1 = await bob.connect();
    const d2 = await bob.connect();
    await d1.enter(room.code);
    await d2.enter(room.code);

    await bob.post(`/api/rooms/${room.code}/leave`);
    assert.equal((await d1.waitFor("room:removed")).reason, "left");
    assert.equal((await d2.waitFor("room:removed")).reason, "left");
    await watcher.waitFor("message:new", (p) => p.message.event === "leave");
    const p = await watcher.waitFor("room:presence", (x) => x.onlineCount === 1);
    assert.deepEqual(p.onlineUserIds, [admin.user.id]);
  });

  test("messages are never persisted to the database", async () => {
    const tables = await prisma.$queryRaw`
      SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`;
    const names = tables.map((t) => t.table_name).filter((n) => n !== "_prisma_migrations");
    // V3 adds metadata-only tables (sessions, invites); still no message table of any kind.
    assert.deepEqual(names, ["room_bans", "room_invites", "room_members", "rooms", "sessions", "users"]);

    const { admin, room } = await userWithRoom();
    const a = await admin.connect();
    await a.enter(room.code);
    const marker = `needle-${Date.now()}`;
    await a.emit("message:send", { code: room.code, text: marker });
    const hits = await prisma.$queryRawUnsafe(
      `SELECT count(*)::int AS n FROM users u, rooms r
       WHERE u.username LIKE $1 OR r.name LIKE $1`,
      `%${marker}%`,
    );
    assert.equal(hits[0].n, 0);
  });

  test("message rate limit", async () => {
    const { admin, room } = await userWithRoom();
    const a = await admin.connect();
    await a.enter(room.code);
    const results = [];
    for (let i = 0; i < 25; i++) results.push(await a.emit("message:send", { code: room.code, text: `m${i}` }));
    assert.ok(results.some((r) => r.error?.code === "RATE_LIMITED"));
  });
});
