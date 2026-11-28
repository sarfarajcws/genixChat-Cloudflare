/** V3 sessions: creation, validation, logout revocation, revoke others, expiry, V2 token rejection. */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import jwt from "jsonwebtoken";
import { prisma, sleep, uniqueName } from "./helpers.js";
import { createContext } from "./fixtures.js";

const ctx = createContext();
before(ctx.start);
after(ctx.stop);

const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36";

/** Logs the same account in as a separate device (own cookie jar). */
async function loginAs(username, password = "correct-horse-1", userAgent) {
  const c = ctx.client();
  const res = await fetch(c.baseUrl + "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-genix-client": "web", ...(userAgent ? { "user-agent": userAgent } : {}) },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200);
  c.cookie = res.headers.get("set-cookie").split(";")[0];
  c.user = (await res.json()).user;
  return c;
}

describe("sessions", () => {
  test("login creates a session row with a coarse device label (no UA, token or IP stored)", async () => {
    const username = uniqueName("sess");
    await ctx.client().post("/api/auth/signup", { username, password: "correct-horse-1", confirmPassword: "correct-horse-1" });
    const phone = await loginAs(username, undefined, CHROME_ANDROID);

    const rows = await prisma.session.findMany({ where: { userId: phone.user.id } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].deviceLabel, "Chrome on Android");
    const stored = JSON.stringify(rows[0]);
    assert.equal(stored.includes("Mozilla"), false, "full user agent not stored");
    assert.equal(stored.includes(phone.cookie.split("=")[1]), false, "token not stored");

    const token = phone.cookie.split("=")[1];
    const claims = jwt.decode(token);
    assert.equal(claims.sid, rows[0].id, "JWT carries the session id");
    assert.equal(claims.sub, phone.user.id);

    const me = await phone.get("/api/auth/me");
    assert.equal(me.status, 200);
    assert.equal(me.body.session.id, rows[0].id);
  });

  test("logout revokes the session server-side: the old token stops working and sockets drop", async () => {
    const c = await ctx.user();
    const stolen = c.cookie;
    const socket = await c.connect();
    const revoked = socket.waitFor("session:revoked");

    assert.equal((await c.post("/api/auth/logout")).status, 204);
    assert.equal((await revoked).reason, "logout");
    await sleep(100);
    assert.equal(socket.socket.connected, false, "socket disconnected immediately");

    const replay = await fetch(c.baseUrl + "/api/auth/me", { headers: { cookie: stolen } });
    assert.equal(replay.status, 401, "old token rejected after logout");
    const row = await prisma.session.findFirst({ where: { userId: c.user.id } });
    assert.ok(row.revokedAt);
  });

  test("multiple sessions: list, revoke one (its sockets drop, the others stay), revoke others", async () => {
    const username = uniqueName("multi");
    await ctx.client().post("/api/auth/signup", { username, password: "correct-horse-1", confirmPassword: "correct-horse-1" });
    const laptop = await loginAs(username);
    const phone = await loginAs(username, undefined, CHROME_ANDROID);
    const tablet = await loginAs(username);

    const list = await laptop.get("/api/sessions");
    assert.equal(list.body.sessions.length, 3);
    assert.equal(list.body.sessions.filter((s) => s.current).length, 1);
    assert.ok(list.body.sessions.every((s) => !("userAgent" in s) && !("token" in s)));

    const phoneSocket = await phone.connect();
    const laptopSocket = await laptop.connect();
    const phoneSessionId = (await phone.get("/api/auth/me")).body.session.id;
    const kicked = phoneSocket.waitFor("session:revoked");
    assert.equal((await laptop.del(`/api/sessions/${phoneSessionId}`)).status, 204);
    await kicked;
    await sleep(100);
    assert.equal(phoneSocket.socket.connected, false);
    assert.equal(laptopSocket.socket.connected, true, "other devices unaffected");
    assert.equal((await phone.get("/api/auth/me")).status, 401);

    // Revoking an already-revoked or foreign session → SESSION_NOT_FOUND
    assert.equal((await laptop.del(`/api/sessions/${phoneSessionId}`)).body.error.code, "SESSION_NOT_FOUND");
    const stranger = await ctx.user();
    const laptopSessionId = (await laptop.get("/api/auth/me")).body.session.id;
    assert.equal((await stranger.del(`/api/sessions/${laptopSessionId}`)).body.error.code, "SESSION_NOT_FOUND");

    const others = await laptop.post("/api/sessions/revoke-others");
    assert.equal(others.body.revoked, 1);
    assert.equal((await tablet.get("/api/auth/me")).status, 401);
    assert.equal((await laptop.get("/api/auth/me")).status, 200, "current device stays signed in");
    assert.equal((await laptop.get("/api/sessions")).body.sessions.length, 1);
  });

  test("an expired session is rejected even though the JWT signature is valid", async () => {
    const c = await ctx.user();
    await prisma.session.updateMany({ where: { userId: c.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await c.get("/api/auth/me");
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, "UNAUTHORIZED");
    await assert.rejects(() => c.connect(), /UNAUTHORIZED/);
  });

  test("V2 stateless JWTs (no session id) are rejected everywhere", async () => {
    const c = await ctx.user();
    // Exactly how V2 signed tokens: subject + issuer, no sid, no audience.
    const v2 = jwt.sign({}, process.env.JWT_SECRET, { subject: c.user.id, issuer: "genix-chat", algorithm: "HS256", expiresIn: "7d" });
    const legacy = ctx.client();
    legacy.cookie = `genix_session=${v2}`;
    assert.equal((await legacy.get("/api/auth/me")).status, 401);
    assert.equal((await legacy.get("/api/rooms")).status, 401);
    await assert.rejects(() => legacy.connect(), /UNAUTHORIZED/);

    // A token naming someone else's session id is rejected too.
    const other = await ctx.user();
    const otherSid = (await other.get("/api/auth/me")).body.session.id;
    const forged = jwt.sign({ sid: otherSid }, process.env.JWT_SECRET, {
      subject: c.user.id,
      issuer: "genix-chat",
      audience: "genix-v3",
      algorithm: "HS256",
      expiresIn: "1d",
    });
    legacy.cookie = `genix_session=${forged}`;
    assert.equal((await legacy.get("/api/auth/me")).status, 401);
  });
});
