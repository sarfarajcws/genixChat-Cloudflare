import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { initialRoomState, nameFor, roomReducer } from "../src/state/roomReducer.js";

const msg = (id, extra = {}) => ({ id, type: "user", userId: "u1", username: "alice", text: `text ${id}`, createdAt: "2026-09-27T10:00:00Z", reactions: [], ...extra });
const ready = (messages = [], members = []) =>
  roomReducer(initialRoomState, { type: "SNAPSHOT", payload: { room: { id: "r1", onlineCount: 1 }, members, messages, typing: [], hasMore: false } });

describe("roomReducer", () => {
  test("snapshot, append, optimistic reconciliation by clientId", () => {
    let s = ready([msg("a")]);
    s = roomReducer(s, { type: "PENDING", message: { ...msg("local-1"), clientId: "c1", pending: true } });
    s = roomReducer(s, { type: "MESSAGE", message: { ...msg("b"), clientId: "c1" } });
    assert.deepEqual(s.messages.map((m) => m.id), ["a", "b"]);
    s = roomReducer(s, { type: "MESSAGE", message: msg("b") });
    assert.equal(s.messages.length, 2, "dedup");
  });

  test("edit updates the message and live reply previews (no history kept)", () => {
    let s = ready([msg("a"), msg("b", { replyTo: { id: "a", userId: "u1", excerpt: "text a" } })]);
    s = roomReducer(s, { type: "EDITED", id: "a", text: "changed", editedAt: "2026-09-27T10:01:00Z" });
    assert.equal(s.messages[0].text, "changed");
    assert.equal(s.messages[0].editedAt, "2026-09-27T10:01:00Z");
    assert.equal(s.messages[1].replyTo.excerpt, "changed");
    assert.equal(JSON.stringify(s).includes("text a"), false);
  });

  test("expired/deleted messages vanish; replies show the parent as unavailable without its text", () => {
    let s = ready([msg("a"), msg("b", { replyTo: { id: "a", excerpt: "text a" } }), msg("c", { replyTo: { id: "b", excerpt: "text b" } })]);
    s = roomReducer(s, { type: "EXPIRED", ids: ["a"] });
    assert.deepEqual(s.messages.map((m) => m.id), ["b", "c"]);
    assert.deepEqual(s.messages[0].replyTo, { id: "a", unavailable: true, reason: "expired" });
    assert.equal(JSON.stringify(s).includes("text a"), false, "parent text gone from state");
    s = roomReducer(s, { type: "DELETED", id: "b" });
    assert.deepEqual(s.messages[0].replyTo, { id: "b", unavailable: true, reason: "deleted" });
  });

  test("reactions, clear, history prepend, unread marker", () => {
    let s = ready([msg("c"), msg("d")]);
    s = roomReducer(s, { type: "REACTIONS", messageId: "c", reactions: [{ emoji: "👍", userIds: ["u2"] }] });
    assert.deepEqual(s.messages[0].reactions, [{ emoji: "👍", userIds: ["u2"] }]);
    s = roomReducer(s, { type: "HISTORY", messages: [msg("a"), msg("b"), msg("c")], hasMore: false });
    assert.deepEqual(s.messages.map((m) => m.id), ["a", "b", "c", "d"]);
    s = roomReducer(s, { type: "MARK_UNREAD", id: "d" });
    s = roomReducer(s, { type: "MARK_UNREAD", id: "c" });
    assert.equal(s.unreadFromId, "d", "first unseen message wins");
    s = roomReducer(s, { type: "EXPIRED", ids: ["d"] });
    assert.equal(s.unreadFromId, null, "divider removed with its message");
    s = roomReducer(s, { type: "CLEARED" });
    assert.deepEqual(s.messages, []);
  });

  test("presence: online / away / offline per member", () => {
    const members = [
      { userId: "u1", username: "alice", online: true, status: "online" },
      { userId: "u2", username: "bob", online: false, status: "offline" },
    ];
    let s = ready([], members);
    s = roomReducer(s, { type: "PRESENCE", onlineUserIds: ["u1", "u2"], awayUserIds: ["u2"], onlineCount: 2 });
    assert.deepEqual(s.members.map((m) => m.status), ["online", "away"]);
    assert.equal(s.room.onlineCount, 2);
    s = roomReducer(s, { type: "PRESENCE", onlineUserIds: ["u2"], awayUserIds: [], onlineCount: 1 });
    assert.deepEqual(s.members.map((m) => m.status), ["offline", "online"]);
  });

  test("member profile updates and settings changes", () => {
    let s = ready([], [{ userId: "u1", username: "alice", displayName: null, avatar: { kind: "generated" } }]);
    s = roomReducer(s, { type: "MEMBER_UPDATED", member: { userId: "u1", displayName: "Alice", avatar: { kind: "preset", preset: "c1" } } });
    assert.equal(nameFor(new Map(s.members.map((m) => [m.userId, m])), "u1"), "Alice");
    s = roomReducer(s, { type: "SETTINGS", room: { messageTtlSeconds: 300, inviteOnly: true } });
    assert.equal(s.room.messageTtlSeconds, 300);
    assert.equal(s.room.inviteOnly, true);
  });

  test("ending a room drops every message from memory", () => {
    let s = ready([msg("a"), msg("b")]);
    s = roomReducer(s, { type: "ENDED", ended: { reason: "kicked" } });
    assert.deepEqual(s.messages, []);
    assert.equal(s.phase, "ended");
  });
});
