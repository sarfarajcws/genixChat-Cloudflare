/** Multi-device presence end to end: one user = one presence entry across sockets and sessions. */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sleep } from "./helpers.js";
import { createContext } from "./fixtures.js";

const ctx = createContext();
before(ctx.start);
after(ctx.stop);

/** Logs the same account in as another device (separate session). */
async function secondDevice(client) {
  const c = ctx.client();
  await c.post("/api/auth/login", { username: client.user.username, password: "correct-horse-1" });
  c.user = client.user;
  return c;
}

describe("multi-device presence", () => {
  test("same user, several sockets and sessions: one online user, capacity unaffected", async () => {
    const { admin, room } = await ctx.room({ maxUsers: 2 });
    const bob = await ctx.member(room);
    const bobPhone = await secondDevice(bob);
    const watcher = await ctx.enter(admin, room);
    const d1 = await ctx.enter(bob, room);
    const d2 = await ctx.enter(bob, room);
    const d3 = await ctx.enter(bobPhone, room);
    assert.equal(d3.snapshot.room.onlineCount, 2);
    const p = await watcher.waitFor("room:presence", (x) => x.onlineUserIds.includes(bob.user.id));
    assert.equal(p.onlineCount, 2);
    const full = await (await ctx.user()).post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal(full.body.error.code, "ROOM_FULL", "capacity counts unique users");
    assert.ok(d1 && d2);
  });

  test("disconnecting one device keeps the user online; the final one takes them offline", async () => {
    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    const bobPhone = await secondDevice(bob);
    const watcher = await ctx.enter(admin, room);
    const laptop = await ctx.enter(bob, room);
    const phone = await ctx.enter(bobPhone, room);

    watcher.clearEvents();
    laptop.disconnect();
    await sleep(150);
    assert.equal(watcher.events.some((e) => e.event === "message:new" && e.payload.message.event === "offline"), false);
    const details = await admin.get(`/api/rooms/${room.code}`);
    assert.equal(details.body.members.find((m) => m.userId === bob.user.id).status, "online");

    phone.disconnect();
    await watcher.waitFor("message:new", (x) => x.message.event === "offline" && x.message.userId === bob.user.id);
    const after = await watcher.waitFor("room:presence", (x) => !x.onlineUserIds.includes(bob.user.id));
    assert.deepEqual(after.onlineUserIds, [admin.user.id]);
  });

  test("away only when every device is away", async () => {
    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    const watcher = await ctx.enter(admin, room);
    const laptop = await ctx.enter(bob, room);
    const phone = await ctx.enter(bob, room);

    await phone.emit("presence:set", { away: true });
    await sleep(100);
    assert.equal((await admin.get(`/api/rooms/${room.code}`)).body.members.find((m) => m.userId === bob.user.id).status, "online");

    await laptop.emit("presence:set", { away: true });
    const p = await watcher.waitFor("room:presence", (x) => x.awayUserIds.includes(bob.user.id));
    assert.ok(p.onlineUserIds.includes(bob.user.id), "away users are still present");
    assert.equal((await admin.get(`/api/rooms/${room.code}`)).body.members.find((m) => m.userId === bob.user.id).status, "away");

    await laptop.emit("presence:set", { away: false });
    await watcher.waitFor("room:presence", (x) => !x.awayUserIds.includes(bob.user.id));
  });

  test("revoking one device's session keeps the user present via their other device", async () => {
    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    const bobPhone = await secondDevice(bob);
    const watcher = await ctx.enter(admin, room);
    await ctx.enter(bob, room);
    const phone = await ctx.enter(bobPhone, room);
    const phoneSession = (await bobPhone.get("/api/auth/me")).body.session.id;

    watcher.clearEvents();
    await bob.del(`/api/sessions/${phoneSession}`);
    await sleep(200);
    assert.equal(phone.socket.connected, false);
    assert.equal(watcher.events.some((e) => e.event === "message:new" && e.payload.message.event === "offline"), false);
    assert.equal((await admin.get(`/api/rooms/${room.code}`)).body.members.find((m) => m.userId === bob.user.id).online, true);
  });

  test("typing from one device, cleared when that user's last device leaves", async () => {
    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    const watcher = await ctx.enter(admin, room);
    const d1 = await ctx.enter(bob, room);
    const d2 = await ctx.enter(bob, room);
    await d1.emit("typing:set", { code: room.code, isTyping: true });
    await watcher.waitFor("typing:update", (p) => p.typing.length === 1);
    d1.disconnect();
    await sleep(100);
    d2.disconnect();
    await watcher.waitFor("typing:update", (p) => p.typing.length === 0);
  });
});
