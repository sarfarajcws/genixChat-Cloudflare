// @ts-nocheck
/**
 * RoomRuntime / RoomRuntimeManager unit tests with a fake clock: lifetimes, grace period,
 * dispose(), memory guards, replies, edits, reactions, search, presence.
 * No database, no sockets, no real waiting.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, test } from "vitest";
import { FakeScheduler } from "./fakeScheduler.js";

import { getConfig } from "../src/config";
const { RoomRuntimeManager } = await import("../src/realtime/runtime/RoomRuntimeManager");

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

let clock;
let manager;
let events;

const user = (name = "alice") => ({ id: randomUUID(), username: name, displayName: null });
const room = (ttl = null) => ({ id: randomUUID(), code: "123456", name: "Room", ownerId: randomUUID(), messageTtlSeconds: ttl });
const msg = (u, text) => ({ id: randomUUID(), type: "user", userId: u.id, username: u.username, text });

function setup(options = {}) {
  clock = new FakeScheduler();
  events = [];
  manager = new RoomRuntimeManager({}).configure({
    scheduler: clock,
    broadcast: (roomId, event, payload) => events.push({ roomId, event, payload }),
    emptyRoomGraceMs: 15_000,
    maxMessagesPerRoom: 5000,
    maxMessagesTotal: 50_000,
    maxRooms: 5000,
    snapshotMessageLimit: 500,
    ...options,
  });
}

/** A room runtime with one online user. */
function openRoom(ttl = null) {
  const r = room(ttl);
  const rt = manager.ensure(r);
  const u = user();
  rt.attach("s1", u);
  return { r, rt, u };
}

beforeEach(() => setup());

describe("disappearing messages (server-authoritative, one timer per room)", () => {
  for (const [label, ttl] of [
    ["5 minutes", 300],
    ["1 hour", 3600],
    ["24 hours", 86_400],
    ["custom (90 seconds)", 90],
    ["custom (7 days)", 7 * 86_400],
  ]) {
    test(`${label}: expires exactly at createdAt + lifetime`, () => {
      const { rt, u } = openRoom(ttl);
      const { message } = rt.addMessage(msg(u, "hello"));
      assert.equal(message.expiresAt, message.createdAt + ttl * 1000);
      assert.equal(rt.serialize(message).expiresAt, new Date(message.createdAt + ttl * 1000).toISOString());

      clock.advance(ttl * 1000 - 1);
      assert.equal(rt.messageCount, 1, "still there 1 ms before expiry");
      clock.advance(1);
      assert.equal(rt.messageCount, 0, "gone at expiry");
      const expired = events.find((e) => e.event === "message:expired");
      assert.deepEqual(expired.payload.ids, [message.id]);
      assert.equal(expired.payload.reason, "expired");
      assert.equal(rt.search("hello", 10).length, 0, "no longer searchable");
    });
  }

  test("until everyone leaves: no timer, no time-based expiry", () => {
    const { rt, u } = openRoom(null);
    const { message } = rt.addMessage(msg(u, "stay"));
    assert.equal(message.expiresAt, null);
    assert.equal(rt.nextExpiryAt, null);
    assert.equal(clock.activeTimers, 0, "no expiry timer scheduled");
    clock.advance(30 * DAY);
    assert.equal(rt.messageCount, 1);
  });

  test("many messages share ONE room timer, expiring in order", () => {
    const { rt, u } = openRoom(300);
    for (let i = 0; i < 100; i++) {
      rt.addMessage(msg(u, `m${i}`));
      clock.advance(1000);
    }
    assert.equal(clock.activeTimers, 1, "a single expiry timer for 100 timed messages");
    clock.advance(300_000 - 100_000 + 500); // first ~half expired
    assert.ok(rt.messageCount > 0 && rt.messageCount < 100);
    clock.advance(DAY);
    assert.equal(rt.messageCount, 0);
    assert.equal(clock.activeTimers, 0);
  });

  test("shortening the lifetime also shortens existing messages; lengthening never extends them", () => {
    const { rt, u } = openRoom(DAY / 1000);
    const { message: a } = rt.addMessage(msg(u, "a"));
    clock.advance(10 * MIN);
    rt.applySettings({ messageTtlSeconds: 300 }); // a is 10 min old: expires immediately
    assert.equal(rt.messageCount, 0);
    assert.ok(events.some((e) => e.event === "message:expired" && e.payload.ids.includes(a.id)));

    const { message: b } = rt.addMessage(msg(u, "b"));
    rt.applySettings({ messageTtlSeconds: 3600 });
    assert.equal(b.expiresAt, b.createdAt + 300_000, "not extended");
    rt.applySettings({ messageTtlSeconds: null });
    assert.equal(b.expiresAt, b.createdAt + 300_000, "switching to until-everyone-leaves doesn't extend");
    const { message: c } = rt.addMessage(msg(u, "c"));
    assert.equal(c.expiresAt, null);
    clock.advance(301_000);
    assert.equal(rt.getMessage(b.id), undefined);
    assert.ok(rt.getMessage(c.id));
  });

  test("editing and reacting never change a message's expiry", () => {
    const { rt, u } = openRoom(300);
    const { message } = rt.addMessage(msg(u, "x"));
    const expiresAt = message.expiresAt;
    clock.advance(200_000);
    rt.editMessage(message.id, "y");
    rt.toggleReaction(message.id, u.id, "👍");
    assert.equal(message.expiresAt, expiresAt);
    clock.advance(100_000);
    assert.equal(rt.messageCount, 0);
  });
});

describe("empty-room grace period and dispose()", () => {
  test("last user leaves → messages kept for 15 s → destroyed", () => {
    const { r, rt, u } = openRoom();
    rt.addMessage(msg(u, "secret"));
    const { roomEmpty } = rt.detach("s1", u.id);
    assert.equal(roomEmpty, true);
    assert.equal(rt.inGrace, true);
    clock.advance(14_999);
    assert.equal(manager.get(r.id), rt);
    assert.equal(rt.messageCount, 1, "kept during grace");
    clock.advance(1);
    assert.equal(manager.get(r.id), undefined, "runtime released");
    assert.equal(rt.disposed, true);
    assert.equal(rt.messageCount, 0, "messages destroyed");
    assert.equal(manager.totalMessageCount(), 0);
    assert.equal(clock.activeTimers, 0, "no timers leak");
  });

  test("reconnecting during grace cancels destruction and keeps messages", () => {
    const { r, rt, u } = openRoom(3600);
    rt.addMessage(msg(u, "keep me"));
    rt.detach("s1", u.id);
    clock.advance(10_000);
    rt.attach("s2", u); // refresh / reconnect
    assert.equal(rt.inGrace, false);
    clock.advance(60_000);
    assert.equal(manager.get(r.id), rt);
    assert.equal(rt.messageCount, 1);
  });

  test("grace applies to timed rooms too: TTL is only the MAXIMUM lifetime", () => {
    const { r, rt, u } = openRoom(86_400);
    rt.addMessage(msg(u, "24h message"));
    rt.detach("s1", u.id);
    clock.advance(15_000);
    assert.equal(manager.get(r.id), undefined);
  });

  test("grace of 0 destroys immediately (configurable)", () => {
    setup({ emptyRoomGraceMs: 0 });
    const { r, rt, u } = openRoom();
    rt.addMessage(msg(u, "bye"));
    rt.detach("s1", u.id);
    assert.equal(manager.get(r.id), undefined);
    assert.equal(rt.messageCount, 0);
  });

  test("dispose() clears messages, typing, expiry/grace/typing timers and presence", () => {
    const { r, rt, u } = openRoom(300);
    const bob = user("bob");
    rt.attach("s2", bob);
    rt.addMessage(msg(u, "a"));
    rt.setTyping(u, true);
    rt.setTyping(bob, true);
    assert.ok(clock.activeTimers >= 3);
    manager.dispose(r.id);
    assert.equal(clock.activeTimers, 0, "every timer cleared");
    assert.equal(rt.messageCount, 0);
    assert.deepEqual(rt.typingList(), []);
    assert.equal(rt.onlineCount, 0);
    assert.deepEqual(rt.socketIds(), []);
    assert.throws(() => rt.addMessage(msg(u, "late")), /after dispose/);
  });

  test("disposeAll() (server shutdown/restart) destroys every conversation", () => {
    for (let i = 0; i < 5; i++) {
      const { rt, u } = openRoom(i % 2 ? 3600 : null);
      rt.addMessage(msg(u, `room ${i}`));
    }
    assert.equal(manager.roomCount(), 5);
    manager.disposeAll();
    assert.equal(manager.roomCount(), 0);
    assert.equal(manager.totalMessageCount(), 0);
    assert.equal(clock.activeTimers, 0);
  });

  test("no leak over many open/close cycles", () => {
    for (let i = 0; i < 500; i++) {
      const { rt, u } = openRoom(i % 3 ? 300 : null);
      rt.addMessage(msg(u, "x"));
      rt.setTyping(u, true);
      rt.detach("s1", u.id);
      clock.advance(15_000);
    }
    assert.equal(manager.roomCount(), 0);
    assert.equal(manager.totalMessageCount(), 0);
    assert.equal(clock.activeTimers, 0);
  });
});

describe("memory safety guards", () => {
  test("MESSAGE_RUNTIME_MAX_PER_ROOM drops the oldest, keeps the newest", () => {
    setup({ maxMessagesPerRoom: 100 });
    const { rt, u } = openRoom();
    const ids = [];
    for (let i = 0; i < 150; i++) ids.push(rt.addMessage(msg(u, `m${i}`)).message.id);
    assert.equal(rt.messageCount, 100);
    assert.equal(rt.getMessage(ids[49]), undefined);
    assert.ok(rt.getMessage(ids[50]));
    assert.ok(rt.getMessage(ids[149]));
  });

  test("default per-room guard is 5000 (not a small product limit)", () => {
    assert.equal(getConfig({ ENVIRONMENT: "test", DATABASE_URL: "postgresql://x@h/db", JWT_SECRET: "x".repeat(32), ROOM_PASSWORD_PEPPER: "p".repeat(32), CLIENT_ORIGINS: "https://a.example", COOKIE_SAMESITE: "lax" } as any).runtime.maxMessagesPerRoom, 5000);
  });

  test("global budget trims the largest room first and notifies clients", () => {
    setup({ maxMessagesTotal: 1000 });
    const big = openRoom();
    const small = openRoom();
    for (let i = 0; i < 900; i++) big.rt.addMessage(msg(big.u, "b"));
    for (let i = 0; i < 200; i++) small.rt.addMessage(msg(small.u, "s"));
    assert.equal(manager.totalMessageCount(), 1000);
    assert.equal(small.rt.messageCount, 200, "small room untouched");
    assert.equal(big.rt.messageCount, 800);
    assert.ok(events.some((e) => e.event === "message:expired" && e.payload.reason === "memory"));
  });

  test("maximum active rooms returns SERVER_BUSY instead of growing without bound", () => {
    setup({ maxRooms: 3 });
    openRoom();
    openRoom();
    openRoom();
    assert.throws(() => manager.ensure(room()), (e) => e.code === "SERVER_BUSY");
  });
});

describe("replies, edits, deletes, reactions, search (runtime only)", () => {
  test("a reply stores only the parent id; its preview disappears with the parent", () => {
    const { rt, u } = openRoom(300);
    const { message: parent } = rt.addMessage(msg(u, "original text"));
    clock.advance(60_000);
    const { message: reply } = rt.addMessage({ ...msg(u, "answer"), replyToId: parent.id });
    assert.equal(reply.replyToId, parent.id);
    assert.equal("replyText" in reply || JSON.stringify([...Object.values(reply)]).includes("original text"), false, "no copy of the parent text");
    assert.equal(rt.serialize(reply).replyTo.excerpt, "original text");
    clock.advance(240_000); // parent expires, reply still alive
    assert.equal(rt.getMessage(parent.id), undefined);
    assert.deepEqual(rt.serialize(reply).replyTo, { id: parent.id, unavailable: true });
  });

  test("edit replaces text with no history; delete removes the message entirely", () => {
    const { rt, u } = openRoom();
    const { message } = rt.addMessage(msg(u, "first"));
    rt.editMessage(message.id, "second");
    assert.equal(message.text, "second");
    assert.ok(message.editedAt);
    assert.equal(JSON.stringify(rt.serialize(message)).includes("first"), false);
    assert.equal(rt.deleteMessage(message.id), true);
    assert.equal(rt.getMessage(message.id), undefined);
    assert.equal(rt.messageCount, 0);
    assert.equal(rt.search("second", 10).length, 0);
  });

  test("reactions toggle per user and are capped per message", () => {
    const { rt, u } = openRoom();
    const bob = user("bob");
    const { message } = rt.addMessage(msg(u, "react"));
    assert.equal(rt.toggleReaction(message.id, u.id, "👍"), "added");
    assert.equal(rt.toggleReaction(message.id, bob.id, "👍"), "added");
    assert.deepEqual(rt.serialize(message).reactions, [{ emoji: "👍", userIds: [u.id, bob.id] }]);
    assert.equal(rt.toggleReaction(message.id, u.id, "👍"), "removed");
    assert.equal(rt.toggleReaction(message.id, bob.id, "👍"), "removed");
    assert.deepEqual(rt.serialize(message).reactions, []);
    const emojis = ["😀", "😁", "😂", "🤣", "😃", "😄", "😅", "😆", "😉", "😊", "😋", "😎", "😍", "😘", "🥰", "😗", "😙", "😚", "🙂", "🤗"];
    for (const e of emojis) rt.toggleReaction(message.id, u.id, e);
    assert.equal(rt.toggleReaction(message.id, u.id, "🤩"), null, "21st distinct reaction refused");
  });

  test("search is case-insensitive, newest first, user messages only", () => {
    const { rt, u } = openRoom();
    rt.addMessage(msg(u, "Deploy on Friday"));
    rt.addMessage({ id: randomUUID(), type: "system", event: "join", text: "deploy bot joined" });
    rt.addMessage(msg(u, "no DEPLOY today"));
    const results = rt.search("deploy", 10);
    assert.deepEqual(results.map((m) => m.text), ["no DEPLOY today", "Deploy on Friday"]);
  });

  test("snapshot sends the newest N; history pages older ones", () => {
    setup({ snapshotMessageLimit: 50 });
    const { rt, u } = openRoom();
    for (let i = 0; i < 120; i++) rt.addMessage(msg(u, `m${i}`));
    const snap = rt.snapshotMessages();
    assert.equal(snap.length, 50);
    assert.equal(snap[0].text, "m70");
    assert.equal(rt.hasOlderThan(snap[0].id), true);
    const older = rt.history(snap[0].id, 50);
    assert.equal(older[0].text, "m20");
    assert.equal(older.at(-1).text, "m69");
    const oldest = rt.history(older[0].id, 50);
    assert.equal(oldest.length, 20);
    assert.equal(rt.hasOlderThan(oldest[0].id), false);
  });
});

describe("multi-device presence (userId → Set<socketId>)", () => {
  test("one user on several devices is one online user; offline only after the last one", () => {
    const { rt, u } = openRoom();
    assert.equal(rt.attach("s2", u).userCameOnline, false);
    rt.attach("s3", u);
    assert.equal(rt.onlineCount, 1);
    assert.equal(rt.detach("s1", u.id).userWentOffline, false);
    assert.equal(rt.detach("s2", u.id).userWentOffline, false);
    assert.equal(rt.userStatus(u.id), "online");
    assert.equal(rt.detach("s3", u.id).userWentOffline, true);
    assert.equal(rt.userStatus(u.id), "offline");
  });

  test("away only when every device is away", () => {
    const { rt, u } = openRoom();
    rt.attach("s2", u);
    assert.equal(rt.setAway("s1", u.id, true), false, "one device still active → still online");
    assert.equal(rt.userStatus(u.id), "online");
    assert.equal(rt.setAway("s2", u.id, true), true);
    assert.equal(rt.userStatus(u.id), "away");
    assert.deepEqual(rt.awayUserIds(), [u.id]);
    assert.equal(rt.presencePayload().onlineCount, 1, "away users still count as present");
    assert.equal(rt.setAway("s1", u.id, false), true);
    assert.equal(rt.userStatus(u.id), "online");
  });

  test("typing is cleared when a user's last device leaves and auto-expires", () => {
    const { rt, u } = openRoom();
    const bob = user("bob");
    rt.attach("b1", bob);
    rt.setTyping(bob, true);
    assert.equal(rt.typingList().length, 1);
    clock.advance(6_000);
    assert.equal(rt.typingList().length, 0, "typing expires");
    rt.setTyping(bob, true);
    rt.detach("b1", bob.id);
    assert.equal(rt.typingList().length, 0, "cleared on leave");
    assert.ok(u);
  });
});
