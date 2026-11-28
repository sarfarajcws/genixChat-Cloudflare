/** V3 invites: creation, hashing, preview, one-time/reusable/max-uses, expiry, revoke, bans, capacity, invite-only rooms. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { prisma } from "./helpers.js";
import { createContext } from "./fixtures.js";

const ctx = createContext();
before(ctx.start);
after(ctx.stop);

const createInvite = async (admin, room, body = {}) => {
  const r = await admin.post(`/api/rooms/${room.code}/invites`, body);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const accept = (c, token) => c.post("/api/invites/accept", { token });
const preview = (c, token) => c.post("/api/invites/preview", { token });

describe("invites", () => {
  test("create: admin only; 256-bit random token returned once; only its SHA-256 hash stored", async () => {
    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    assert.equal((await bob.post(`/api/rooms/${room.code}/invites`, {})).body.error.code, "NOT_ADMIN");
    assert.equal((await bob.get(`/api/rooms/${room.code}/invites`)).body.error.code, "NOT_ADMIN");

    const { invite, token } = await createInvite(admin, room);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(invite.status, "active");
    assert.equal("token" in invite || "tokenHash" in invite, false);

    const row = await prisma.roomInvite.findUnique({ where: { id: invite.id } });
    assert.equal(row.tokenHash, createHash("sha256").update(token).digest("hex"));
    assert.equal(JSON.stringify(row).includes(token), false, "raw token never stored");

    const list = await admin.get(`/api/rooms/${room.code}/invites`);
    assert.equal(list.body.invites.length, 1);
    assert.equal(JSON.stringify(list.body).includes(token), false, "list never exposes tokens");

    const tokens = new Set(await Promise.all(Array.from({ length: 20 }, async () => (await createInvite(admin, room)).token)));
    assert.equal(tokens.size, 20);
  });

  test("validate/preview: shows minimal info; hides the Room ID from non-members", async () => {
    const { admin, room } = await ctx.room({ name: "Secret club" });
    const { token } = await createInvite(admin, room, { maxUses: 5, expiresInSeconds: 3600 });
    const guest = await ctx.user();
    const p = await preview(guest, token);
    assert.equal(p.status, 200);
    assert.equal(p.body.room.name, "Secret club");
    assert.equal(p.body.room.code, undefined);
    assert.equal(p.body.alreadyMember, false);
    assert.equal(p.body.invite.usesLeft, 5);

    assert.equal((await preview(guest, "not-a-token")).status, 400);
    assert.equal((await preview(guest, "A".repeat(43))).body.error.code, "INVITE_INVALID");
    // Unauthenticated
    const anon = ctx.client();
    assert.equal((await anon.post("/api/invites/preview", { token })).status, 401);
  });

  test("reusable invite: many people join; existing members don't consume uses", async () => {
    const { admin, room } = await ctx.room();
    const { invite, token } = await createInvite(admin, room);
    for (let i = 0; i < 3; i++) {
      const c = await ctx.user();
      const r = await accept(c, token);
      assert.equal(r.status, 201);
      assert.equal(r.body.room.code, room.code);
    }
    const again = await accept(admin, token);
    assert.equal(again.status, 200);
    assert.equal(again.body.alreadyMember, true);
    assert.equal((await prisma.roomInvite.findUnique({ where: { id: invite.id } })).useCount, 3);
  });

  test("one-time invite: first use works, reuse → INVITE_USED_UP; concurrent redemption admits exactly one", async () => {
    const { admin, room } = await ctx.room();
    const { token } = await createInvite(admin, room, { maxUses: 1 });
    const first = await ctx.user();
    assert.equal((await accept(first, token)).status, 201);
    const second = await ctx.user();
    const r = await accept(second, token);
    assert.equal(r.status, 410);
    assert.equal(r.body.error.code, "INVITE_USED_UP");
    assert.equal((await preview(second, token)).body.error.code, "INVITE_USED_UP");

    const race = await createInvite(admin, room, { maxUses: 1 });
    const racers = await Promise.all(Array.from({ length: 6 }, () => ctx.user()));
    const results = await Promise.all(racers.map((c) => accept(c, race.token)));
    assert.equal(results.filter((x) => x.status === 201).length, 1);
    assert.equal(results.filter((x) => x.body?.error?.code === "INVITE_USED_UP").length, 5);
  });

  test("max uses N", async () => {
    const { admin, room } = await ctx.room();
    const { token } = await createInvite(admin, room, { maxUses: 2 });
    assert.equal((await accept(await ctx.user(), token)).status, 201);
    assert.equal((await accept(await ctx.user(), token)).status, 201);
    assert.equal((await accept(await ctx.user(), token)).body.error.code, "INVITE_USED_UP");
    for (const maxUses of [0, -1, 1.5, 10_001, "3"]) {
      assert.equal((await admin.post(`/api/rooms/${room.code}/invites`, { maxUses })).status, 400, `${maxUses}`);
    }
  });

  test("expired invite", async () => {
    const { admin, room } = await ctx.room();
    const { invite, token } = await createInvite(admin, room, { expiresInSeconds: 60 });
    assert.ok(Date.parse(invite.expiresAt) > Date.now());
    await prisma.roomInvite.update({ where: { id: invite.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const r = await accept(await ctx.user(), token);
    assert.equal(r.body.error.code, "INVITE_EXPIRED");
    const list = await admin.get(`/api/rooms/${room.code}/invites`);
    assert.equal(list.body.invites[0].status, "expired");
    for (const expiresInSeconds of [10, 31 * 86_400]) {
      assert.equal((await admin.post(`/api/rooms/${room.code}/invites`, { expiresInSeconds })).status, 400);
    }
  });

  test("revoke: admin only; revoked invites stop working", async () => {
    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    const adminHome = await admin.connect();
    const { invite, token } = await createInvite(admin, room);
    assert.equal((await bob.del(`/api/rooms/${room.code}/invites/${invite.id}`)).body.error.code, "NOT_ADMIN");
    assert.equal((await admin.del(`/api/rooms/${room.code}/invites/${invite.id}`)).status, 204);
    await adminHome.waitFor("room:invites-changed");
    assert.equal((await accept(await ctx.user(), token)).body.error.code, "INVITE_REVOKED");
    assert.equal((await admin.del(`/api/rooms/${room.code}/invites/${invite.id}`)).body.error.code, "INVITE_INVALID");
  });

  test("banned users can't use invites; unbanned they can", async () => {
    const { admin, room } = await ctx.room();
    const eve = await ctx.member(room);
    await admin.post(`/api/rooms/${room.code}/members/${eve.user.id}/ban`);
    const { invite, token } = await createInvite(admin, room);
    assert.equal((await preview(eve, token)).body.banned, true);
    const r = await accept(eve, token);
    assert.equal(r.body.error.code, "BANNED");
    assert.equal((await prisma.roomInvite.findUnique({ where: { id: invite.id } })).useCount, 0, "failed use not counted");
    await admin.del(`/api/rooms/${room.code}/bans/${eve.user.id}`);
    assert.equal((await accept(eve, token)).status, 201);
  });

  test("capacity is respected (admin seat stays reserved)", async () => {
    const { admin, room } = await ctx.room({ maxUsers: 2 });
    const { token } = await createInvite(admin, room);
    assert.equal((await accept(await ctx.user(), token)).status, 201);
    const r = await accept(await ctx.user(), token);
    assert.equal(r.body.error.code, "ROOM_FULL");
    await admin.post(`/api/rooms/${room.code}/leave`);
    assert.equal((await accept(await ctx.user(), token)).body.error.code, "ROOM_FULL", "admin seat reserved");
    assert.equal((await accept(admin, token)).status, 201, "admin can return via invite");
  });

  test("joining via invite notifies the room in realtime", async () => {
    const { admin, room } = await ctx.room();
    const a = await ctx.enter(admin, room);
    const { token } = await createInvite(admin, room);
    const newbie = await ctx.user();
    await accept(newbie, token);
    await a.waitFor("message:new", (p) => p.message.event === "join" && p.message.userId === newbie.user.id);
    await a.waitFor("room:members", (p) => p.members.some((m) => m.userId === newbie.user.id));
  });
});

describe("invite-only rooms", () => {
  test("created without a password; password join refused; invite works", async () => {
    const c = await ctx.user();
    const r = await c.post("/api/rooms", { name: "Invite only", maxUsers: 5, inviteOnly: true });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const room = r.body.room;
    assert.equal(room.inviteOnly, true);
    assert.equal(room.hasPassword, false);
    assert.equal((await prisma.room.findUnique({ where: { id: room.id } })).passwordHash, null);

    const guest = await ctx.user();
    assert.equal((await guest.post("/api/rooms/join", { code: room.code, password: "123456" })).body.error.code, "INVITE_REQUIRED");
    const { token } = await createInvite(c, room);
    assert.equal((await accept(guest, token)).status, 201);
  });

  test("normal rooms still require a password at creation", async () => {
    const c = await ctx.user();
    const r = await c.post("/api/rooms", { name: "No pw", maxUsers: 5 });
    assert.equal(r.status, 400);
    assert.ok(r.body.error.details.fields.password);
  });

  test("password + invites: either works while not invite-only; invite-only disables the password", async () => {
    const { admin, room } = await ctx.room();
    const { token } = await createInvite(admin, room);
    assert.equal((await accept(await ctx.user(), token)).status, 201, "invite works on a password room");
    assert.equal((await (await ctx.user()).post("/api/rooms/join", { code: room.code, password: "123456" })).status, 201);

    await admin.request("PATCH", `/api/rooms/${room.code}`, { inviteOnly: true });
    assert.equal((await (await ctx.user()).post("/api/rooms/join", { code: room.code, password: "123456" })).body.error.code, "INVITE_REQUIRED");
    assert.equal((await accept(await ctx.user(), token)).status, 201);

    await admin.request("PATCH", `/api/rooms/${room.code}`, { inviteOnly: false });
    assert.equal((await (await ctx.user()).post("/api/rooms/join", { code: room.code, password: "123456" })).status, 201, "old password kept");
  });

  test("turning invite-only off requires a password when the room has none", async () => {
    const c = await ctx.user();
    const room = (await c.post("/api/rooms", { name: "IO", maxUsers: 5, inviteOnly: true })).body.room;
    let r = await c.request("PATCH", `/api/rooms/${room.code}`, { inviteOnly: false });
    assert.equal(r.body.error.code, "PASSWORD_REQUIRED");
    r = await c.request("PATCH", `/api/rooms/${room.code}`, { inviteOnly: false, password: "246810" });
    assert.equal(r.status, 200);
    assert.equal(r.body.room.inviteOnly, false);
    assert.equal(r.body.room.hasPassword, true);
    assert.equal((await (await ctx.user()).post("/api/rooms/join", { code: room.code, password: "246810" })).status, 201);
  });
});
