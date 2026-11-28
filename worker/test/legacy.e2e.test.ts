import { afterAll, describe, expect, it } from "vitest";
import { Client, legacyRoomHash, legacyUserHash, pool, uid } from "./helpers";

afterAll(() => pool.end());

describe("existing data keeps working (migrated Neon rows)", () => {
  it("logs in an existing user whose Argon2id hash was written by the old Node server", async () => {
    const name = `legacy_${uid()}`;
    const hash = await legacyUserHash("old-password-123");
    await pool.query(
      `insert into users (id, username, username_normalized, password_hash, created_at, updated_at, avatar_version)
       values (gen_random_uuid(), $1, $1, $2, now(), now(), 0)`,
      [name, hash],
    );
    const c = new Client(name);
    const bad = await c.post("/api/auth/login", { username: name, password: "wrong-password-1" });
    expect(bad.status).toBe(401);
    expect(bad.json.error.code).toBe("INVALID_CREDENTIALS");
    const ok = await c.post("/api/auth/login", { username: name, password: "old-password-123" });
    expect(ok.status).toBe(200);
    expect(ok.json.user.username).toBe(name);
    const me = await c.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.json.user.id).toBe(ok.json.user.id);
  }, 30_000);

  it("joins an existing room whose password hash was created with the old pepper", async () => {
    const owner = new Client();
    const ownerUser = await owner.signupAndLogin();
    const code = String(100000 + Math.floor(Math.random() * 899999));
    const hash = await legacyRoomHash("123456");
    const { rows } = await pool.query(
      `insert into rooms (id, code, name, password_hash, max_users, invite_only, owner_id, created_at, updated_at)
       values (gen_random_uuid(), $1, 'Legacy room', $2, 5, false, $3, now(), now()) returning id`,
      [code, hash, ownerUser.id],
    );
    await pool.query(`insert into room_members (room_id, user_id, joined_at) values ($1, $2, now())`, [rows[0].id, ownerUser.id]);

    const guest = new Client();
    await guest.signupAndLogin();
    const wrong = await guest.post("/api/rooms/join", { code, password: "654321" });
    expect(wrong.status).toBe(401);
    expect(wrong.json.error.code).toBe("INVALID_ROOM_PASSWORD");
    const ok = await guest.post("/api/rooms/join", { code, password: "123456" });
    expect(ok.status).toBe(201);
    expect(ok.json.room.memberCount).toBe(2);
    expect(ok.json.room.name).toBe("Legacy room");
  }, 30_000);
});
