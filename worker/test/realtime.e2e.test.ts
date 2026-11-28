import { afterAll, describe, expect, it } from "vitest";
import { io } from "socket.io-client";
import { BASE, Client, ORIGIN, emit, pool, waitFor } from "./helpers";

afterAll(() => pool.end());

async function roomWith(n: number) {
  const admin = new Client();
  const au = await admin.signupAndLogin();
  const { json } = await admin.post("/api/rooms", { name: "Live", maxUsers: Math.max(n + 1, 2), password: "123456" });
  const code = json.room.code as string;
  const members: Client[] = [];
  for (let i = 0; i < n; i++) {
    const m = new Client();
    await m.signupAndLogin();
    await m.post("/api/rooms/join", { code, password: "123456" });
    members.push(m);
  }
  return { admin, au, code, members, roomId: json.room.id as string };
}

describe("socket auth", () => {
  it("rejects a connection without a valid session (connect_error UNAUTHORIZED)", async () => {
    const s = io(BASE, { transports: ["websocket"], reconnection: false, extraHeaders: { Origin: ORIGIN } });
    const err: any = await new Promise((res) => s.once("connect_error", res));
    expect(String(err.message)).toContain("UNAUTHORIZED");
    s.close();
  });
});

describe("messaging", () => {
  it("enter → send/edit/delete/react/history/search/typing/clear with correct fan-out and authz", async () => {
    const { admin, code, members, roomId } = await roomWith(2);
    const [b, c] = members;
    const sa = await admin.connect();
    const sb = await b.connect();
    const sc = await c.connect();

    const snapA = await emit(sa, "room:enter", { code });
    expect(snapA.ok).toBe(true);
    expect(await emit(sb, "room:enter", { code })).toMatchObject({ ok: true });
    // non-members and malformed payloads get structured errors, not crashes
    const outsider = new Client();
    await outsider.signupAndLogin();
    const so = await outsider.connect();
    expect(await emit(so, "room:enter", { code })).toMatchObject({ ok: false, error: { code: "NOT_MEMBER" } });
    expect((await emit(so, "room:enter", { code: "abc" })).ok).toBe(false);
    expect((await emit(sa, "message:send", { code, text: "" })).ok).toBe(false);

    // c has not entered the room → must not receive its messages
    let leaked = false;
    sc.on("message:new", () => (leaked = true));

    const gotB = waitFor(sb, "message:new");
    const sent = await emit(sa, "message:send", { code, text: "hello **world**", clientId: "c1" });
    expect(sent.ok).toBe(true);
    const nb = await gotB;
    expect(nb.message.text).toBe("hello **world**");
    expect(nb.roomId).toBe(roomId);
    const id = sent.message.id;

    // edit: only the author
    expect(await emit(sb, "message:edit", { code, messageId: id, text: "hax" })).toMatchObject({ ok: false });
    const edited = waitFor(sb, "message:edited");
    expect((await emit(sa, "message:edit", { code, messageId: id, text: "hello edited" })).ok).toBe(true);
    expect((await edited).text).toBe("hello edited");

    // reply + reaction
    const reply = await emit(sb, "message:send", { code, text: "re", replyToId: id });
    expect(reply.ok).toBe(true);
    const react = waitFor(sa, "reaction:update");
    expect((await emit(sb, "reaction:toggle", { code, messageId: id, emoji: "👍" })).ok).toBe(true);
    expect((await react).reactions).toBeTruthy();
    expect((await emit(sb, "reaction:toggle", { code, messageId: id, emoji: "abc" })).ok).toBe(false);

    // search + history
    const found = await emit(sa, "message:search", { code, query: "edited" });
    expect(found.results.length).toBe(1);
    for (let i = 0; i < 5; i++) await emit(sa, "message:send", { code, text: `bulk ${i}` });
    const snap2 = await emit(sb, "room:enter", { code });
    expect(snap2.messages.length).toBe(7);
    const hist = await emit(sb, "message:history", { code, beforeId: snap2.messages[3].id, limit: 2 });
    expect(hist.ok).toBe(true);
    expect(hist.messages.length).toBeLessThanOrEqual(2);

    // typing
    const typing = waitFor(sa, "typing:update");
    await emit(sb, "typing:set", { code, isTyping: true });
    expect(JSON.stringify((await typing).typing)).toBeTruthy();

    // delete: author or admin only
    expect((await emit(sb, "message:delete", { code, messageId: id })).ok).toBe(false);
    const del = waitFor(sb, "message:deleted");
    expect((await emit(sa, "message:delete", { code, messageId: id })).ok).toBe(true);
    expect((await del).id).toBe(id);
    // admin may delete another member's message
    const bmsg = await emit(sb, "message:send", { code, text: "mine" });
    expect((await emit(sa, "message:delete", { code, messageId: bmsg.message.id })).ok).toBe(true);

    // clear: admin only
    expect((await emit(sb, "chat:clear", { code })).ok).toBe(false);
    const cleared = waitFor(sb, "chat:cleared");
    expect((await emit(sa, "chat:clear", { code })).ok).toBe(true);
    await cleared;
    expect(leaked).toBe(false);
    [sa, sb, sc, so].forEach((s) => s.close());
  });

  it("messages are never written to the database", async () => {
    const { admin, code } = await roomWith(0);
    const s = await admin.connect();
    await emit(s, "room:enter", { code });
    await emit(s, "message:send", { code, text: "SECRET-PLAINTEXT-123" });
    const { rows } = await pool.query(
      "select table_name from information_schema.columns where table_schema='public' and (column_name ilike '%text%' or column_name ilike '%content%' or column_name ilike '%body%')",
    );
    for (const r of rows) {
      const hit = await pool.query(`select 1 from "${r.table_name}" t where t::text like '%SECRET-PLAINTEXT-123%'`);
      expect(hit.rowCount).toBe(0);
    }
    s.close();
  });
});

describe("presence & membership events", () => {
  it("presence follows connect/disconnect/away; members and rooms refresh on join", async () => {
    const { admin, members, code, roomId } = await roomWith(1);
    const [b] = members;
    const sa = await admin.connect();
    await emit(sa, "room:enter", { code });
    const online = waitFor(sa, "room:presence", (p) => p.roomId === roomId && p.onlineCount === 2);
    const sb = await b.connect();
    await emit(sb, "room:enter", { code });
    expect((await online).onlineCount).toBe(2);

    const away = waitFor(sa, "room:presence", (p) => p.awayUserIds.length === 1);
    await emit(sb, "presence:set", { away: true });
    await away;

    const off = waitFor(sa, "room:presence", (p) => p.onlineCount === 1);
    sb.close();
    await off;

    // a new member joining via REST updates the admin live
    const changed = waitFor(sa, "room:members", (p) => p.roomId === roomId && p.members.length === 3);
    const n = new Client();
    await n.signupAndLogin();
    // room has maxUsers 2 → raise capacity first
    await admin.patch(`/api/rooms/${code}`, { maxUsers: 5 });
    await n.post("/api/rooms/join", { code, password: "123456" });
    await changed;
    sa.close();
  });

  it("kick, ban and delete reach the affected sockets in real time", async () => {
    const { admin, members, code, roomId } = await roomWith(3);
    const [k, bn, other] = members;
    const sk = await k.connect();
    const sbn = await bn.connect();
    const so = await other.connect();
    for (const s of [sk, sbn, so]) await emit(s, "room:enter", { code });

    const kicked = waitFor(sk, "room:removed", (p) => p.code === code);
    const me = (await k.get("/api/auth/me")).json.user;
    expect((await admin.post(`/api/rooms/${code}/members/${me.id}/kick`)).status).toBe(204);
    expect((await kicked).reason).toBe("kicked");
    // kicked socket is out of the room: messages are refused
    expect((await emit(sk, "message:send", { code, text: "x" })).ok).toBe(false);

    const banned = waitFor(sbn, "room:removed", (p) => p.code === code);
    const bu = (await bn.get("/api/auth/me")).json.user;
    await admin.post(`/api/rooms/${code}/members/${bu.id}/ban`);
    expect((await banned).reason).toBe("banned");

    const deleted = waitFor(so, "room:deleted", (p) => JSON.stringify(p).includes(roomId) || JSON.stringify(p).includes(code));
    expect((await admin.del(`/api/rooms/${code}`)).status).toBe(204);
    await deleted;
    [sk, sbn, so].forEach((s) => s.close());
  });

  it("revoking a session disconnects exactly that device's socket", async () => {
    const a = new Client();
    await a.signupAndLogin();
    const b = new Client(a.name);
    await b.post("/api/auth/login", { username: a.name, password: "correct horse battery" });
    const sa = await a.connect();
    const sb = await b.connect();
    const list = await a.get("/api/sessions");
    const other = list.json.sessions.find((s: any) => !s.current);
    const revoked = waitFor(sb, "session:revoked");
    const closed = new Promise((r) => sb.once("disconnect", r));
    await a.del(`/api/sessions/${other.id}`);
    await revoked;
    await closed;
    expect(sa.connected).toBe(true);
    sa.close();
  });

  it("a flood of events is cut off instead of overloading the hub", async () => {
    const { admin, code } = await roomWith(0);
    const s = await admin.connect();
    await emit(s, "room:enter", { code });
    const closed = new Promise((r) => s.once("disconnect", r));
    for (let i = 0; i < 400; i++) s.emit("typing:set", { code, isTyping: i % 2 === 0 });
    await Promise.race([closed, new Promise((_, rej) => setTimeout(() => rej(new Error("not cut off")), 8000))]);
  });
});
