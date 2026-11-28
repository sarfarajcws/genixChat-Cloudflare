import { afterAll, describe, expect, it } from "vitest";
import { BASE, Client, ORIGIN, pool } from "./helpers";

afterAll(() => pool.end());

describe("security & plumbing", () => {
  it("health + security headers + CORS for the configured origin only", async () => {
    const ok = await fetch(`${BASE}/api/health`, { headers: { Origin: ORIGIN } });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(ok.headers.get("access-control-allow-credentials")).toBe("true");
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(ok.headers.get("x-powered-by")).toBeNull();
    const evil = await fetch(`${BASE}/api/health`, { headers: { Origin: "https://evil.example" } });
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
    const pre = await fetch(`${BASE}/api/auth/login`, {
      method: "OPTIONS",
      headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-genix-client" },
    });
    expect(pre.status).toBeLessThan(300);
    expect(pre.headers.get("access-control-allow-headers")?.toLowerCase()).toContain("x-genix-client");
  });

  it("rejects cross-site writes: bad origin, missing client header, non-JSON body", async () => {
    const body = JSON.stringify({ username: "abc", password: "x" });
    const post = (headers: Record<string, string>) =>
      fetch(`${BASE}/api/auth/login`, { method: "POST", headers, body });
    expect((await post({ Origin: "https://evil.example", "X-Genix-Client": "web", "Content-Type": "application/json" })).status).toBe(403);
    const noHeader = await post({ Origin: ORIGIN, "Content-Type": "application/json" });
    expect(noHeader.status).toBe(403);
    expect((await noHeader.json()).error.code).toBe("CSRF_REJECTED");
    const form = await post({ Origin: ORIGIN, "X-Genix-Client": "web", "Content-Type": "application/x-www-form-urlencoded" });
    expect(form.status).toBe(400);
  });

  it("unauthenticated access is refused; malformed JSON is a 400; unknown API route is a JSON 404", async () => {
    const c = new Client();
    expect((await c.get("/api/rooms")).status).toBe(401);
    const bad = await fetch(`${BASE}/api/auth/login`, {
      method: "POST",
      headers: { Origin: ORIGIN, "X-Genix-Client": "web", "Content-Type": "application/json" },
      body: "{nope",
    });
    expect(bad.status).toBe(400);
    expect((await c.get("/api/nope")).status).toBe(404);
  });

  it("signup validation, duplicate usernames (case-insensitive) and no enumeration on login", async () => {
    const c = new Client();
    expect((await c.post("/api/auth/signup", { username: c.name, password: "short", confirmPassword: "short" })).status).toBe(400);
    expect((await c.post("/api/auth/signup", { username: c.name, password: "longenough1", confirmPassword: "different1" })).status).toBe(400);
    expect((await c.post("/api/auth/signup", { username: c.name, password: "longenough1", confirmPassword: "longenough1" })).status).toBe(201);
    const dup = await c.post("/api/auth/signup", { username: c.name.toUpperCase(), password: "longenough1", confirmPassword: "longenough1" });
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe("USERNAME_TAKEN");
    const unknown = await c.post("/api/auth/login", { username: "nobody_here_xyz", password: "whatever123" });
    const wrong = await c.post("/api/auth/login", { username: c.name, password: "whatever123" });
    expect(unknown.status).toBe(401);
    expect(unknown.json).toEqual(wrong.json);
  });

  it("login sets an HttpOnly cookie; logout revokes the session server-side", async () => {
    const c = new Client();
    await c.post("/api/auth/signup", { username: c.name, password: "longenough1", confirmPassword: "longenough1" });
    const login = await c.post("/api/auth/login", { username: c.name, password: "longenough1" });
    const setCookie = login.res.headers.get("set-cookie")!;
    expect(setCookie).toMatch(/genix_session=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(login.json.user.passwordHash).toBeUndefined();
    const token = c.cookie;
    expect((await c.get("/api/auth/me")).status).toBe(200);
    expect((await c.post("/api/auth/logout")).status).toBe(204);
    // the old token must be dead even if the cookie is replayed
    const replay = new Client();
    replay.cookie = token;
    expect((await replay.get("/api/auth/me")).status).toBe(401);
  });
});

describe("sessions, profile, avatars", () => {
  it("lists devices, revokes another device, and revoke-others keeps the current one", async () => {
    const a = new Client();
    await a.signupAndLogin();
    const b = new Client(a.name);
    await b.post("/api/auth/login", { username: a.name, password: "correct horse battery" });
    const list = await a.get("/api/sessions");
    expect(list.json.sessions.length).toBe(2);
    expect(list.json.sessions.filter((s: any) => s.current).length).toBe(1);
    const other = list.json.sessions.find((s: any) => !s.current);
    expect((await a.del(`/api/sessions/${other.id}`)).status).toBe(204);
    expect((await b.get("/api/auth/me")).status).toBe(401);
    const c = new Client(a.name);
    await c.post("/api/auth/login", { username: a.name, password: "correct horse battery" });
    const r = await a.post("/api/sessions/revoke-others");
    expect(r.json.revoked.length).toBe(1);
    expect((await a.get("/api/auth/me")).status).toBe(200);
    expect((await c.get("/api/auth/me")).status).toBe(401);
  });

  it("updates profile, validates and serves avatar images only to people sharing a room", async () => {
    const a = new Client();
    const ua = await a.signupAndLogin();
    const up = await a.patch("/api/profile", { displayName: "Ada", avatarPreset: "c3" });
    expect(up.status).toBe(200);
    expect(up.json.user.displayName).toBe("Ada");

    // 1x1 PNG padded to pass the minimum-size sniff
    const png = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const put = await a.req("PUT", "/api/profile/avatar", png, { "Content-Type": "image/png" });
    expect(put.status).toBe(200);
    expect(put.json.user.avatar.kind).toBe("image");

    const svg = await a.req("PUT", "/api/profile/avatar", new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>".padEnd(64)), {
      "Content-Type": "image/svg+xml",
    });
    expect(svg.status).toBe(400);
    const big = await a.req("PUT", "/api/profile/avatar", new Uint8Array(70_000), { "Content-Type": "image/png" });
    expect(big.status).toBe(413);

    const stranger = new Client();
    await stranger.signupAndLogin();
    expect((await stranger.get(`/api/users/${ua.id}/avatar`)).status).toBe(404);

    const room = await a.post("/api/rooms", { name: "Shared", maxUsers: 3, password: "111111" });
    await stranger.post("/api/rooms/join", { code: room.json.room.code, password: "111111" });
    const img = await stranger.get(`/api/users/${ua.id}/avatar`);
    expect(img.status).toBe(200);
    expect(img.res.headers.get("content-type")).toBe("image/png");
    expect(img.res.headers.get("content-security-policy")).toContain("sandbox");
    const prof = await stranger.get(`/api/users/${ua.id}`);
    expect(prof.json.user.displayName).toBe("Ada");
    expect(prof.json.user.passwordHash).toBeUndefined();
  });
});

describe("rooms", () => {
  it("create → join → capacity (admin seat reserved) → leave → kick/ban/unban → delete", async () => {
    const admin = new Client();
    const au = await admin.signupAndLogin();
    const made = await admin.post("/api/rooms", { name: "Team", maxUsers: 3, password: "123456" });
    expect(made.status).toBe(201);
    const room = made.json.room;
    expect(room.code).toMatch(/^\d{6}$/);
    expect(room.isAdmin).toBe(true);
    expect(room.hasPassword).toBe(true);
    expect(room.passwordHash).toBeUndefined();

    const u1 = new Client();
    const u2 = new Client();
    const u3 = new Client();
    const user1 = await u1.signupAndLogin();
    await u2.signupAndLogin();
    await u3.signupAndLogin();

    expect((await u1.post("/api/rooms/join", { code: room.code, password: "000000" })).json.error.code).toBe("INVALID_ROOM_PASSWORD");
    expect((await u1.post("/api/rooms/join", { code: "999999", password: "123456" })).json.error.code).toBe("ROOM_NOT_FOUND");
    const j1 = await u1.post("/api/rooms/join", { code: room.code, password: "123456" });
    expect(j1.status).toBe(201);
    const again = await u1.post("/api/rooms/join", { code: room.code, password: "123456" });
    expect(again.status).toBe(200);
    expect(again.json.alreadyMember).toBe(true);
    expect((await u2.post("/api/rooms/join", { code: room.code, password: "123456" })).status).toBe(201);
    // maxUsers 3 = admin + 2 others → the third non-admin is refused
    const full = await u3.post("/api/rooms/join", { code: room.code, password: "123456" });
    expect(full.status).toBe(409);
    expect(full.json.error.code).toBe("ROOM_FULL");

    expect((await u1.get(`/api/rooms/${room.code}`)).json.members.length).toBe(3);
    expect((await u3.get(`/api/rooms/${room.code}`)).json.error.code).toBe("NOT_MEMBER");
    expect((await u1.patch(`/api/rooms/${room.code}`, { name: "Hax" })).json.error.code).toBe("NOT_ADMIN");

    const upd = await admin.patch(`/api/rooms/${room.code}`, { name: "Team 2", maxUsers: 4, messageTtlSeconds: 3600 });
    expect(upd.status).toBe(200);
    expect(upd.json.room.name).toBe("Team 2");
    expect((await admin.patch(`/api/rooms/${room.code}`, { maxUsers: 2 })).json.error.code).toBe("CAPACITY_BELOW_MEMBERS");
    expect((await admin.patch(`/api/rooms/${room.code}`, { inviteOnly: true })).status).toBe(200);
    expect((await admin.patch(`/api/rooms/${room.code}`, { inviteOnly: false })).status).toBe(200);

    expect((await admin.post(`/api/rooms/${room.code}/members/${au.id}/kick`)).json.error.code).toBe("CANNOT_TARGET_SELF");
    expect((await u1.post(`/api/rooms/${room.code}/leave`)).status).toBe(204);
    expect((await u1.get(`/api/rooms/${room.code}`)).status).toBe(403);
    await u1.post("/api/rooms/join", { code: room.code, password: "123456" });
    expect((await admin.post(`/api/rooms/${room.code}/members/${user1.id}/ban`)).status).toBe(204);
    const banned = await u1.post("/api/rooms/join", { code: room.code, password: "123456" });
    expect(banned.json.error.code).toBe("BANNED");
    expect((await admin.get(`/api/rooms/${room.code}/bans`)).json.bans.length).toBe(1);
    expect((await admin.del(`/api/rooms/${room.code}/bans/${user1.id}`)).status).toBe(204);
    expect((await u1.post("/api/rooms/join", { code: room.code, password: "123456" })).status).toBe(201);
    expect((await admin.post(`/api/rooms/${room.code}/members/${user1.id}/kick`)).status).toBe(204);

    const list = await admin.get("/api/rooms");
    expect(list.json.rooms.some((r: any) => r.code === room.code)).toBe(true);
    expect((await u2.del(`/api/rooms/${room.code}`)).json.error.code).toBe("NOT_ADMIN");
    expect((await admin.del(`/api/rooms/${room.code}`)).status).toBe(204);
    expect((await u2.get(`/api/rooms/${room.code}`)).status).toBe(404);
  });

  it("concurrent joins never exceed capacity", async () => {
    const admin = new Client();
    await admin.signupAndLogin();
    const { json } = await admin.post("/api/rooms", { name: "Race", maxUsers: 4, password: "222222" }); // 3 seats for others
    const clients = await Promise.all(
      Array.from({ length: 8 }, async () => {
        const c = new Client();
        await c.signupAndLogin();
        return c;
      }),
    );
    const results = await Promise.all(clients.map((c) => c.post("/api/rooms/join", { code: json.room.code, password: "222222" })));
    expect(results.filter((r) => r.status === 201).length).toBe(3);
    expect(results.filter((r) => r.json?.error?.code === "ROOM_FULL").length).toBe(5);
    const { rows } = await pool.query("select count(*)::int as n from room_members rm join rooms r on r.id = rm.room_id where r.code = $1", [json.room.code]);
    expect(rows[0].n).toBe(4);
  });
});

describe("invites", () => {
  it("invite-only rooms refuse the password; invites preview/accept; revoke/expiry/use limits", async () => {
    const admin = new Client();
    await admin.signupAndLogin();
    const { json } = await admin.post("/api/rooms", { name: "Private", maxUsers: 6, inviteOnly: true });
    const code = json.room.code;
    expect(json.room.inviteOnly).toBe(true);

    const guest = new Client();
    await guest.signupAndLogin();
    expect((await guest.post("/api/rooms/join", { code, password: "123456" })).json.error.code).toBe("INVITE_REQUIRED");
    expect((await guest.post("/api/invites/preview", { token: "x".repeat(43) })).json.error.code).toBe("INVITE_INVALID");

    const inv = await admin.post(`/api/rooms/${code}/invites`, { maxUses: 1, expiresInSeconds: 3600 });
    expect(inv.status).toBe(201);
    expect(inv.json.token).toHaveLength(43);
    expect(JSON.stringify(inv.json.invite)).not.toContain(inv.json.token);
    // only a hash is stored
    const stored = await pool.query("select token_hash from room_invites where id = $1", [inv.json.invite.id]);
    expect(stored.rows[0].token_hash).toHaveLength(64);
    expect(stored.rows[0].token_hash).not.toBe(inv.json.token);

    const prev = await guest.post("/api/invites/preview", { token: inv.json.token });
    expect(prev.status).toBe(200);
    expect(prev.json.room.name).toBe("Private");
    expect(prev.json.room.code).toBeUndefined(); // Room ID is not revealed to non-members

    const acc = await guest.post("/api/invites/accept", { token: inv.json.token });
    expect(acc.status).toBe(201);
    expect(acc.json.room.memberCount).toBe(2);
    const second = new Client();
    await second.signupAndLogin();
    expect((await second.post("/api/invites/accept", { token: inv.json.token })).json.error.code).toBe("INVITE_USED_UP");
    // existing member re-opening a used-up link is told it is used up too; no use is consumed
    expect((await admin.get(`/api/rooms/${code}/invites`)).json.invites[0].useCount).toBe(1);

    const inv2 = await admin.post(`/api/rooms/${code}/invites`, {});
    expect((await admin.del(`/api/rooms/${code}/invites/${inv2.json.invite.id}`)).status).toBe(204);
    expect((await second.post("/api/invites/accept", { token: inv2.json.token })).json.error.code).toBe("INVITE_REVOKED");

    await pool.query("update room_invites set expires_at = now() - interval '1 minute' where id = $1", [inv2.json.invite.id]);
    const inv3 = await admin.post(`/api/rooms/${code}/invites`, { expiresInSeconds: 60 });
    await pool.query("update room_invites set expires_at = (now() at time zone 'utc') - interval '1 minute' where id = $1", [inv3.json.invite.id]);
    expect((await second.post("/api/invites/accept", { token: inv3.json.token })).json.error.code).toBe("INVITE_EXPIRED");
  });

  it("a single-use invite admits exactly one of many concurrent redeemers; capacity holds", async () => {
    const admin = new Client();
    await admin.signupAndLogin();
    const { json } = await admin.post("/api/rooms", { name: "Once", maxUsers: 10, inviteOnly: true });
    const inv = await admin.post(`/api/rooms/${json.room.code}/invites`, { maxUses: 1 });
    const clients = await Promise.all(
      Array.from({ length: 6 }, async () => {
        const c = new Client();
        await c.signupAndLogin();
        return c;
      }),
    );
    const results = await Promise.all(clients.map((c) => c.post("/api/invites/accept", { token: inv.json.token })));
    expect(results.filter((r) => r.status === 201).length).toBe(1);
    expect(results.filter((r) => r.json?.error?.code === "INVITE_USED_UP").length).toBe(5);
    const { rows } = await pool.query("select use_count from room_invites where id = $1", [inv.json.invite.id]);
    expect(rows[0].use_count).toBe(1);

    // unlimited invite + small room: capacity is enforced under concurrency
    const small = await admin.post("/api/rooms", { name: "Tiny", maxUsers: 3, inviteOnly: true });
    const inv2 = await admin.post(`/api/rooms/${small.json.room.code}/invites`, {});
    const r2 = await Promise.all(clients.map((c) => c.post("/api/invites/accept", { token: inv2.json.token })));
    expect(r2.filter((r) => r.status === 201).length).toBe(2);
    expect(r2.filter((r) => r.json?.error?.code === "ROOM_FULL").length).toBe(4);
  });
});
