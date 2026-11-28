/** V3 security: CSRF/origin, headers, authorization, malformed payloads, brute force, rate limits, log redaction. */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { io as ioClient } from "socket.io-client";
import { sleep, uniqueName } from "./helpers.js";
import { createContext } from "./fixtures.js";

const ctx = createContext();
before(ctx.start);
after(ctx.stop);

const ALLOWED_ORIGIN = "http://localhost:5173"; // CLIENT_ORIGINS in the test env
const { accountThrottle } = await import("../src/middleware/bruteForce.js");
const { logError, redactString, securityEvent, setLogSink } = await import("../src/utils/securityLog.js");

describe("cross-site request protection", () => {
  test("state-changing requests need the X-Genix-Client header, even with a valid cookie", async () => {
    const c = await ctx.user();
    const res = await fetch(`${c.baseUrl}/api/rooms`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: c.cookie },
      body: JSON.stringify({ name: "x", maxUsers: 3, password: "123456" }),
    });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error.code, "CSRF_REJECTED");
    // Reads don't need it.
    assert.equal((await fetch(`${c.baseUrl}/api/rooms`, { headers: { cookie: c.cookie } })).status, 200);
  });

  test("production-like cross-origin: allowed origin works end to end, others are refused", async () => {
    const c = await ctx.user();
    const base = c.baseUrl;

    const preflight = await fetch(`${base}/api/rooms`, {
      method: "OPTIONS",
      headers: { origin: ALLOWED_ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "content-type,x-genix-client" },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), ALLOWED_ORIGIN);
    assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
    assert.match(preflight.headers.get("access-control-allow-headers"), /x-genix-client/i);

    const evilPreflight = await fetch(`${base}/api/rooms`, {
      method: "OPTIONS",
      headers: { origin: "https://evil.example", "access-control-request-method": "POST", "access-control-request-headers": "x-genix-client" },
    });
    assert.equal(evilPreflight.headers.get("access-control-allow-origin"), null);

    const ok = await fetch(`${base}/api/rooms`, {
      method: "POST",
      headers: { origin: ALLOWED_ORIGIN, "content-type": "application/json", "x-genix-client": "web", cookie: c.cookie },
      body: JSON.stringify({ name: "Cross-origin", maxUsers: 3, password: "123456" }),
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.headers.get("access-control-allow-origin"), ALLOWED_ORIGIN);

    const evil = await fetch(`${base}/api/rooms`, {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/json", "x-genix-client": "web", cookie: c.cookie },
      body: JSON.stringify({ name: "x", maxUsers: 3, password: "123456" }),
    });
    assert.equal(evil.status, 403);
    assert.equal((await evil.json()).error.code, "ORIGIN_NOT_ALLOWED");

    const form = await fetch(`${base}/api/rooms`, {
      method: "POST",
      headers: { origin: ALLOWED_ORIGIN, "content-type": "application/x-www-form-urlencoded", "x-genix-client": "web", cookie: c.cookie },
      body: "name=x&maxUsers=3&password=123456",
    });
    assert.equal(form.status, 400, "non-JSON bodies refused");
  });

  test("Socket.IO: allowed origin connects with the cookie; other origins are refused", async () => {
    const c = await ctx.user();
    const connect = (origin) =>
      new Promise((resolve) => {
        const s = ioClient(c.baseUrl, { transports: ["websocket"], extraHeaders: { cookie: c.cookie, origin }, reconnection: false, forceNew: true });
        s.once("connect", () => {
          s.disconnect();
          resolve("connected");
        });
        s.once("connect_error", () => resolve("refused"));
      });
    assert.equal(await connect(ALLOWED_ORIGIN), "connected");
    assert.equal(await connect("https://evil.example"), "refused");
  });

  test("security headers", async () => {
    const res = await fetch(`${ctx.server.baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-powered-by"), null);
    assert.match(res.headers.get("permissions-policy"), /microphone=\(\)/);
  });
});

describe("authorization", () => {
  test("every admin action is refused for non-admins (HTTP and socket)", async () => {
    const { admin, room } = await ctx.room();
    const bob = await ctx.member(room);
    const carol = await ctx.member(room);
    const b = await ctx.enter(bob, room);
    const base = `/api/rooms/${room.code}`;
    const attempts = [
      bob.request("PATCH", base, { name: "pwned" }),
      bob.request("PATCH", base, { messageTtlSeconds: 60 }),
      bob.post(`${base}/invites`, {}),
      bob.get(`${base}/invites`),
      bob.post(`${base}/members/${carol.user.id}/kick`),
      bob.post(`${base}/members/${carol.user.id}/ban`),
      bob.get(`${base}/bans`),
      bob.del(`${base}/bans/${carol.user.id}`),
      bob.del(base),
    ];
    for (const r of await Promise.all(attempts)) assert.equal(r.body.error.code, "NOT_ADMIN");
    assert.equal((await b.emit("chat:clear", { code: room.code })).error.code, "NOT_ADMIN");
    // Client-supplied role flags are ignored.
    assert.equal((await b.emit("chat:clear", { code: room.code, isAdmin: true, role: "admin" })).error.code, "NOT_ADMIN");
    assert.ok(admin);
  });

  test("an admin who left has no admin powers until they rejoin", async () => {
    const { admin, room } = await ctx.room();
    await ctx.member(room);
    await admin.post(`/api/rooms/${room.code}/leave`);
    assert.equal((await admin.request("PATCH", `/api/rooms/${room.code}`, { name: "x" })).body.error.code, "NOT_MEMBER");
    assert.equal((await admin.post(`/api/rooms/${room.code}/invites`, {})).body.error.code, "NOT_MEMBER");
    await admin.post("/api/rooms/join", { code: room.code, password: "123456" });
    assert.equal((await admin.request("PATCH", `/api/rooms/${room.code}`, { name: "Renamed" })).status, 200);
  });

  test("settings validation: capacity can't drop below members; Room ID immutable", async () => {
    const { admin, room } = await ctx.room({ maxUsers: 5 });
    await ctx.member(room);
    await ctx.member(room);
    assert.equal((await admin.request("PATCH", `/api/rooms/${room.code}`, { maxUsers: 2 })).body.error.code, "CAPACITY_BELOW_MEMBERS");
    const r = await admin.request("PATCH", `/api/rooms/${room.code}`, { maxUsers: 3, code: "000000", ownerId: "x" });
    assert.equal(r.status, 200);
    assert.equal(r.body.room.code, room.code);
    assert.equal(r.body.room.maxUsers, 3);
  });

  test("malformed socket payloads and events before entering are rejected without crashing", async () => {
    const { admin, room } = await ctx.room();
    const s = await admin.connect();
    assert.equal((await s.emit("message:send", { code: room.code, text: "hi" })).error.code, "NOT_MEMBER", "must enter first");
    await s.enter(room.code);
    const bad = [
      ["message:send", "just a string"],
      ["message:send", null],
      ["message:send", [1, 2, 3]],
      ["message:send", { code: room.code, text: 42 }],
      ["message:send", { code: "abc", text: "hi" }],
      ["message:send", { code: room.code, text: "x".repeat(5000) }],
      ["message:send", { code: room.code, text: "ok", replyToId: "not-a-uuid" }],
      ["message:edit", { code: room.code, messageId: "../../etc", text: "x" }],
      ["reaction:toggle", { code: room.code, messageId: 7, emoji: "👍" }],
      ["message:search", { code: room.code, query: { $gt: "" } }],
      ["message:history", { code: room.code, beforeId: "x", limit: 1e9 }],
      ["typing:set", { code: room.code, isTyping: "yes" }],
      ["presence:set", { away: "maybe" }],
      ["room:enter", { code: { toString: 1 } }],
    ];
    for (const [event, payload] of bad) {
      const r = await s.emit(event, payload);
      assert.equal(r.ok, false, `${event} ${JSON.stringify(payload)}`);
      assert.ok(["BAD_REQUEST", "NOT_MEMBER"].includes(r.error.code), `${event}: ${r.error.code}`);
      assert.equal(JSON.stringify(r).includes("at "), false, "no stack traces");
    }
    assert.equal((await s.emit("message:send", { code: room.code, text: "still alive" })).ok, true);
  });
});

describe("brute force and rate limits", () => {
  test("per-account lockout after 5 failures; identical for unknown usernames; success resets", async () => {
    accountThrottle.reset();
    const username = uniqueName("bf");
    const c = ctx.client();
    await c.post("/api/auth/signup", { username, password: "correct-horse-1", confirmPassword: "correct-horse-1" });
    for (let i = 0; i < 5; i++) {
      assert.equal((await c.post("/api/auth/login", { username, password: "wrong-pass-1" })).body.error.code, "INVALID_CREDENTIALS");
    }
    const locked = await c.post("/api/auth/login", { username, password: "correct-horse-1" });
    assert.equal(locked.status, 429, "even the right password waits during the lockout");
    assert.match(locked.body.error.message, /Try again in \d+ minute/);

    const ghost = uniqueName("ghost");
    for (let i = 0; i < 5; i++) await c.post("/api/auth/login", { username: ghost, password: "wrong-pass-1" });
    const ghostLocked = await c.post("/api/auth/login", { username: ghost, password: "whatever-1" });
    assert.equal(ghostLocked.status, 429);
    assert.equal(ghostLocked.body.error.message, locked.body.error.message, "no username enumeration via lockout");

    accountThrottle.reset();
    assert.equal((await c.post("/api/auth/login", { username, password: "correct-horse-1" })).status, 200);
  });

  test("HTTP rate limits: failed room joins", async () => {
    process.env.GENIX_TEST_RATE_LIMITS = "on";
    try {
      const { room } = await ctx.room();
      const c = await ctx.user();
      let last;
      for (let i = 0; i < 12; i++) last = await c.post("/api/rooms/join", { code: room.code, password: "000000" });
      assert.equal(last.status, 429);
      assert.equal(last.body.error.code, "RATE_LIMITED");
    } finally {
      delete process.env.GENIX_TEST_RATE_LIMITS;
    }
  });

  test("Socket.IO limits: typing and room-enter floods are throttled; event floods drop the connection", async () => {
    const { admin, room } = await ctx.room();
    const s = await ctx.enter(admin, room);
    const typing = [];
    for (let i = 0; i < 60; i++) typing.push(await s.emit("typing:set", { code: room.code, isTyping: i % 2 === 0 }));
    assert.ok(typing.some((r) => r.error?.code === "RATE_LIMITED"), "typing throttled");

    const enters = [];
    for (let i = 0; i < 40; i++) enters.push(await s.emit("room:enter", { code: room.code }));
    assert.ok(enters.some((r) => r.error?.code === "RATE_LIMITED"), "room enter throttled");

    const flooder = await (await ctx.user()).connect();
    for (let i = 0; i < 260; i++) flooder.socket.emit("presence:set", { away: false });
    await sleep(300);
    assert.equal(flooder.socket.connected, false, "flooding connection dropped");
  });
});

describe("log redaction", () => {
  test("errors are logged without secrets, cookies, tokens or message content", () => {
    const lines = [];
    const restore = setLogSink((l) => lines.push(l));
    try {
      const jwtLike = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk_lmnopqrs";
      const token = "Zx9_Qm2kL0pR7sT4uV1wX8yZ3aB6cD5eF0gH2iJ4kLm";
      const err = new Error(`boom cookie genix_session=${jwtLike}; invite ${token}`);
      err.request = { body: { password: "hunter22", text: "private message" } };
      logError("test", err, { force: true });
      securityEvent(
        "login_failed",
        { userId: "3f1d2c4b-1111-4222-8333-444455556666", password: "hunter22", token, text: "private message", message: "hi", reason: "x" },
        { force: true },
      );
    } finally {
      restore();
    }
    const out = lines.join("\n");
    for (const secret of ["hunter22", "private message", "eyJhbGciOiJIUzI1NiJ9", "Zx9_Qm2kL0pR7sT4uV1wX8yZ3aB6cD5eF0gH2iJ4kLm", "genix_session=ey"]) {
      assert.equal(out.includes(secret), false, `leaked: ${secret}`);
    }
    assert.ok(out.includes("3f1d2c4b-1111-4222-8333-444455556666"), "user ids stay useful");
    assert.equal(redactString("Bearer abc.def"), "[redacted]");
  });

  test("no source file logs message text or raw error objects", async () => {
    const { readdir, readFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const root = new URL("../src", import.meta.url).pathname;
    const files = [];
    const walk = async (d) => {
      for (const e of await readdir(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) await walk(p);
        else if (p.endsWith(".js")) files.push(p);
      }
    };
    await walk(root);
    for (const f of files) {
      const src = await readFile(f, "utf8");
      // config/env.js prints only variable names/validation messages at startup (never values).
      if (!f.endsWith(path.join("config", "env.js"))) {
        assert.equal(/console\.(error|warn|info|debug)\(/.test(src), false, `${f} uses console for errors`);
      }
      assert.equal(/console\.log\([^)]*(text|message|payload|req\.body|cookie|token)/i.test(src), false, `${f} may log sensitive data`);
    }
  });
});
