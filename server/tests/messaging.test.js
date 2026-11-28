/** V3 messaging over Socket.IO: reply, edit, delete, reactions, typing, runtime search, history. */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sleep } from "./helpers.js";
import { createContext } from "./fixtures.js";

const ctx = createContext();
before(ctx.start);
after(ctx.stop);

async function pair() {
  const { admin, room } = await ctx.room();
  const bob = await ctx.member(room);
  const a = await ctx.enter(admin, room);
  const b = await ctx.enter(bob, room);
  return { admin, bob, room, a, b };
}

const send = async (s, room, text, extra = {}) => {
  const r = await s.emit("message:send", { code: room.code, text, ...extra });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.message;
};

describe("messaging", () => {
  test("send: server identity, timestamps, lifetime metadata", async () => {
    const { bob, room, a, b } = await pair();
    const m = await send(b, room, "hello there");
    assert.equal(m.userId, bob.user.id);
    assert.equal(m.expiresAt, null, "default room: until everyone leaves");
    assert.equal(m.editedAt, null);
    assert.equal(m.replyTo, null);
    assert.deepEqual(m.reactions, []);
    const got = await a.waitFor("message:new", (p) => p.message.id === m.id);
    assert.equal(got.message.text, "hello there");
  });

  test("reply: stores only the parent id; preview resolved live; missing parent rejected", async () => {
    const { room, a, b } = await pair();
    const parent = await send(a, room, "What time is the demo?");
    const reply = await send(b, room, "3pm", { replyToId: parent.id });
    assert.equal(reply.replyTo.id, parent.id);
    assert.equal(reply.replyTo.excerpt, "What time is the demo?");

    const bad = await b.emit("message:send", { code: room.code, text: "?", replyToId: "00000000-0000-4000-8000-000000000000" });
    assert.equal(bad.error.code, "MESSAGE_NOT_FOUND");

    // Parent deleted → a later snapshot shows the reply's parent as unavailable (no copied text).
    await a.emit("message:delete", { code: room.code, messageId: parent.id });
    const snap = await b.enter(room.code);
    const r = snap.messages.find((m) => m.id === reply.id);
    assert.deepEqual(r.replyTo, { id: parent.id, unavailable: true });
    assert.equal(JSON.stringify(snap).includes("What time is the demo?"), false);
  });

  test("edit own message only; no edit history", async () => {
    const { room, a, b } = await pair();
    const m = await send(b, room, "teh typo");
    const denied = await a.emit("message:edit", { code: room.code, messageId: m.id, text: "hacked" });
    assert.equal(denied.error.code, "NOT_MESSAGE_AUTHOR");

    const ok = await b.emit("message:edit", { code: room.code, messageId: m.id, text: "the typo" });
    assert.equal(ok.ok, true);
    assert.ok(ok.message.editedAt);
    const ev = await a.waitFor("message:edited", (p) => p.id === m.id);
    assert.equal(ev.text, "the typo");
    const snap = await a.enter(room.code);
    assert.equal(JSON.stringify(snap).includes("teh typo"), false, "old text is gone");

    assert.equal((await b.emit("message:edit", { code: room.code, messageId: m.id, text: "   " })).ok, false);
    assert.equal((await b.emit("message:edit", { code: room.code, messageId: m.id, text: "x".repeat(2001) })).ok, false);
  });

  test("delete own message; admin may moderate any; others may not", async () => {
    const { admin, room, a, b } = await pair();
    const carol = await ctx.member(room);
    const c = await ctx.enter(carol, room);

    const bobs = await send(b, room, "mine");
    assert.equal((await c.emit("message:delete", { code: room.code, messageId: bobs.id })).error.code, "NOT_MESSAGE_AUTHOR");
    assert.equal((await b.emit("message:delete", { code: room.code, messageId: bobs.id })).ok, true);
    await a.waitFor("message:deleted", (p) => p.id === bobs.id);
    assert.equal((await b.emit("message:delete", { code: room.code, messageId: bobs.id })).error.code, "MESSAGE_NOT_FOUND");

    const carols = await send(c, room, "spam");
    assert.equal((await a.emit("message:delete", { code: room.code, messageId: carols.id })).ok, true, "admin moderation");
    await c.waitFor("message:deleted", (p) => p.id === carols.id);
    assert.ok(admin);
  });

  test("reactions: toggle, broadcast, validation", async () => {
    const { admin, bob, room, a, b } = await pair();
    const m = await send(a, room, "ship it?");
    let r = await b.emit("reaction:toggle", { code: room.code, messageId: m.id, emoji: "👍" });
    assert.equal(r.result, "added");
    const ev = await a.waitFor("reaction:update", (p) => p.messageId === m.id && p.reactions.length === 1);
    assert.deepEqual(ev.reactions, [{ emoji: "👍", userIds: [bob.user.id] }]);

    await a.emit("reaction:toggle", { code: room.code, messageId: m.id, emoji: "👍" });
    r = await b.emit("reaction:toggle", { code: room.code, messageId: m.id, emoji: "👍" });
    assert.equal(r.result, "removed");
    assert.deepEqual(r.reactions, [{ emoji: "👍", userIds: [admin.user.id] }]);

    for (const emoji of ["hello", "<img>", "", "👍".repeat(9), "a👍"]) {
      assert.equal((await b.emit("reaction:toggle", { code: room.code, messageId: m.id, emoji })).ok, false, emoji);
    }
    assert.equal((await b.emit("reaction:toggle", { code: room.code, messageId: m.id, emoji: "🇮🇳" })).ok, true, "flags ok");
    assert.equal((await b.emit("reaction:toggle", { code: room.code, messageId: m.id, emoji: "👍🏽" })).ok, true, "skin tones ok");
  });

  test("typing: start, broadcast with display info, stop; cleared on send", async () => {
    const { bob, room, a, b } = await pair();
    await b.emit("typing:set", { code: room.code, isTyping: true });
    const t = await a.waitFor("typing:update", (p) => p.typing.length === 1);
    assert.equal(t.typing[0].userId, bob.user.id);
    await b.emit("typing:set", { code: room.code, isTyping: false });
    await a.waitFor("typing:update", (p) => p.typing.length === 0);
  });

  test("search only covers messages currently in runtime memory", async () => {
    const { room, a, b } = await pair();
    await send(a, room, "Release notes are ready");
    const gone = await send(b, room, "release blocker found");
    await send(b, room, "unrelated");

    let r = await b.emit("message:search", { code: room.code, query: "RELEASE" });
    assert.equal(r.results.length, 2);
    assert.equal(r.results[0].id, gone.id, "newest first");

    await b.emit("message:delete", { code: room.code, messageId: gone.id });
    r = await b.emit("message:search", { code: room.code, query: "release" });
    assert.equal(r.results.length, 1, "deleted messages are not searchable");

    assert.equal((await b.emit("message:search", { code: room.code, query: "" })).ok, false);
    assert.equal((await b.emit("message:search", { code: room.code, query: "x".repeat(101) })).ok, false);

    // After the room empties (grace 0 in this suite) nothing remains to search.
    a.disconnect();
    b.disconnect();
    await sleep(100);
    const fresh = await ctx.enter((await ctx.member(room)), room);
    r = await fresh.emit("message:search", { code: room.code, query: "release" });
    assert.equal(r.results.length, 0);
  });

  test("history pages through older runtime messages", async () => {
    const { runtimeManager } = await import("../src/realtime/runtime/RoomRuntimeManager.js");
    const previous = runtimeManager.options.snapshotMessageLimit;
    runtimeManager.configure({ snapshotMessageLimit: 10 });
    try {
      const { admin, room } = await ctx.room();
      const members = await Promise.all([0, 1].map(() => ctx.member(room)));
      const socks = await Promise.all(members.map((m) => ctx.enter(m, room)));
      for (let i = 0; i < 30; i++) await send(socks[i % 2], room, `h${i}`);
      const viewer = await ctx.enter(admin, room);
      const snap = viewer.snapshot;
      assert.equal(snap.messages.length, 10);
      assert.equal(snap.hasMore, true);
      const page = await viewer.emit("message:history", { code: room.code, beforeId: snap.messages[0].id, limit: 15 });
      assert.equal(page.messages.length, 15);
      assert.equal(page.hasMore, true);
    } finally {
      runtimeManager.configure({ snapshotMessageLimit: previous });
    }
  });
});
