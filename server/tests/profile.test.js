/** V3 profiles: display name, preset + uploaded avatars, visibility, realtime propagation. */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { prisma } from "./helpers.js";
import { createContext, makePng, rawRequest } from "./fixtures.js";

const ctx = createContext();
before(ctx.start);
after(ctx.stop);

describe("profile", () => {
  test("display name: set, normalize, clear, validate; username stays immutable", async () => {
    const c = await ctx.user();
    let r = await c.request("PATCH", "/api/profile", { displayName: "  Ada   Lovelace " });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.displayName, "Ada Lovelace");
    assert.equal(r.body.user.username, c.user.username);

    assert.equal((await c.get("/api/auth/me")).body.user.displayName, "Ada Lovelace");

    for (const bad of ["x".repeat(33), "evil‮name", "zero​width", 42]) {
      r = await c.request("PATCH", "/api/profile", { displayName: bad });
      assert.equal(r.status, 400, JSON.stringify(bad));
    }
    // The username can't be changed through the profile endpoint.
    r = await c.request("PATCH", "/api/profile", { username: "hijack", displayName: "Ada" });
    assert.equal(r.status, 200);
    assert.equal(r.body.user.username, c.user.username);

    r = await c.request("PATCH", "/api/profile", { displayName: "" });
    assert.equal(r.body.user.displayName, null, "empty clears back to the username");
    assert.equal((await c.request("PATCH", "/api/profile", {})).status, 400);
  });

  test("preset avatars", async () => {
    const c = await ctx.user();
    assert.deepEqual((await c.get("/api/auth/me")).body.user.avatar, { kind: "generated" });
    let r = await c.request("PATCH", "/api/profile", { avatarPreset: "c4" });
    assert.deepEqual(r.body.user.avatar, { kind: "preset", preset: "c4" });
    r = await c.request("PATCH", "/api/profile", { avatarPreset: "../../etc" });
    assert.equal(r.status, 400);
    r = await c.request("PATCH", "/api/profile", { avatarPreset: null });
    assert.deepEqual(r.body.user.avatar, { kind: "generated" });
  });

  test("uploaded avatar: validated by content, <= 64 KB, stored in Postgres, served safely", async () => {
    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    const stranger = await ctx.user();
    const png = makePng(4, 4);

    let r = await rawRequest(admin, "PUT", "/api/profile/avatar", png, { "content-type": "image/png" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.user.avatar.kind, "image");
    const version = r.body.user.avatar.version;

    const stored = await prisma.user.findUnique({ where: { id: admin.user.id }, select: { avatarData: true, avatarMime: true } });
    assert.equal(Buffer.from(stored.avatarData).equals(png), true);
    assert.equal(stored.avatarMime, "image/png");

    // A roommate can fetch it; it's served with a fixed type and a locked-down CSP.
    r = await rawRequest(bob, "GET", `/api/users/${admin.user.id}/avatar?v=${version}`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "image/png");
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
    assert.equal(r.raw.equals(png), true);

    // Someone who shares no room with the user can't.
    assert.equal((await rawRequest(stranger, "GET", `/api/users/${admin.user.id}/avatar`)).status, 404);
    assert.equal((await stranger.get(`/api/users/${admin.user.id}`)).status, 404);
    // Unauthenticated requests are rejected.
    assert.equal((await fetch(`${admin.baseUrl}/api/users/${admin.user.id}/avatar`)).status, 401);

    // Profile retrieval by a roommate: public fields only.
    const profile = await bob.get(`/api/users/${admin.user.id}`);
    assert.equal(profile.status, 200);
    assert.deepEqual(Object.keys(profile.body.user).sort(), ["avatar", "displayName", "id", "memberSince", "username"]);
    assert.match(profile.body.user.memberSince, /^\d{4}-\d{2}$/, "month precision only");

    // Remove → back to generated
    r = await admin.del("/api/profile/avatar");
    assert.equal(r.body.user.avatar.kind, "generated");
    assert.equal((await rawRequest(bob, "GET", `/api/users/${admin.user.id}/avatar`)).status, 404);
  });

  test("avatar rejections: SVG/script, spoofed type, oversize, oversized dimensions, wrong route type", async () => {
    const c = await ctx.user();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    let r = await rawRequest(c, "PUT", "/api/profile/avatar", svg, { "content-type": "image/png" });
    assert.equal(r.body.error.code, "AVATAR_INVALID");

    r = await rawRequest(c, "PUT", "/api/profile/avatar", svg, { "content-type": "image/svg+xml" });
    assert.equal(r.status, 400, "SVG content type refused");

    r = await rawRequest(c, "PUT", "/api/profile/avatar", makePng(), { "content-type": "image/jpeg" });
    assert.equal(r.body.error.code, "AVATAR_INVALID", "declared type must match the bytes");

    const huge = Buffer.concat([makePng(), Buffer.alloc(70 * 1024)]);
    r = await rawRequest(c, "PUT", "/api/profile/avatar", huge, { "content-type": "image/png" });
    assert.equal(r.status, 413);

    r = await rawRequest(c, "PUT", "/api/profile/avatar", makePng(2000, 1), { "content-type": "image/png" });
    assert.equal(r.body.error.code, "AVATAR_INVALID", "dimension cap");

    // Raw image bodies are accepted only on the avatar route.
    r = await rawRequest(c, "POST", "/api/rooms", makePng(), { "content-type": "image/png" });
    assert.equal(r.status, 400);
  });

  test("members see display names/avatars, and changes propagate live to active rooms", async () => {
    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    const adminSock = await ctx.enter(admin, room);
    const bobSock = await ctx.enter(bob, room);
    const me = bobSock.snapshot.members.find((m) => m.userId === bob.user.id);
    assert.deepEqual(me.avatar, { kind: "generated" });
    assert.equal(me.status, "online");

    await bob.request("PATCH", "/api/profile", { displayName: "Bobby", avatarPreset: "c2" });
    const upd = await adminSock.waitFor("room:member-updated", (p) => p.member.userId === bob.user.id);
    assert.equal(upd.member.displayName, "Bobby");
    assert.deepEqual(upd.member.avatar, { kind: "preset", preset: "c2" });

    // New messages carry the new display name.
    await bobSock.emit("message:send", { code: room.code, text: "hi" });
    const msg = await adminSock.waitFor("message:new", (p) => p.message.type === "user");
    assert.equal(msg.message.displayName, "Bobby");
    assert.equal(msg.message.username, bob.user.username);

    const details = await admin.get(`/api/rooms/${room.code}`);
    assert.equal(details.body.members.find((m) => m.userId === bob.user.id).displayName, "Bobby");
  });
});
