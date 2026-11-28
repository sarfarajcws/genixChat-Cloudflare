import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { dayLabel, initials, timeLeft, ttlLabel } from "../src/utils/format.js";
import { extractLinks, linkPreview, toHref, tokenize } from "../src/utils/links.js";

describe("links (derived from text only — never fetched)", () => {
  test("detects http(s) and www links; rejects other schemes", () => {
    const t = tokenize("see https://example.com/a?b=1, www.genix.app and javascript:alert(1) or ftp://x.y");
    assert.deepEqual(
      t.filter((x) => x.type === "link").map((x) => x.href),
      ["https://example.com/a?b=1", "https://www.genix.app/"],
    );
    assert.equal(toHref("javascript:alert(1)"), null);
    assert.equal(tokenize("plain text").length, 1);
  });

  test("trailing punctuation is not part of the link", () => {
    assert.deepEqual(extractLinks("Look (https://example.com/page)."), ["https://example.com/page"]);
  });

  test("domain-level preview from the URL string", () => {
    assert.deepEqual(linkPreview("https://www.example.com/docs/intro/"), { host: "example.com", path: "/docs/intro", secure: true });
    assert.deepEqual(linkPreview("http://example.org"), { host: "example.org", path: "", secure: false });
    assert.equal(extractLinks("a https://a.com b https://b.com c https://c.com").length, 2, "capped");
  });
});

describe("formatting", () => {
  test("lifetime labels", () => {
    assert.equal(ttlLabel(null), "Until everyone leaves");
    assert.equal(ttlLabel(300), "5 minutes");
    assert.equal(ttlLabel(3600), "1 hour");
    assert.equal(ttlLabel(86_400), "1 day");
    assert.equal(ttlLabel(5400), "90 minutes");
    assert.equal(ttlLabel(3600, { short: true }), "1h");
  });

  test("countdowns and day dividers", () => {
    const now = Date.parse("2026-09-27T12:00:00Z");
    assert.equal(timeLeft(new Date(now + 59_000).toISOString(), now), "59s");
    assert.equal(timeLeft(new Date(now + 4 * 60_000 + 5000).toISOString(), now), "4m");
    assert.equal(dayLabel(new Date().toISOString()), "Today");
    assert.equal(dayLabel(new Date(Date.now() - 86_400_000).toISOString()), "Yesterday");
  });

  test("initials handle display names with emoji and underscores", () => {
    assert.equal(initials("ada_lovelace"), "AL");
    assert.equal(initials("Grace Hopper"), "GH");
    assert.equal(initials("🙂 Sam"), "🙂S");
    assert.equal(initials(""), "?");
  });
});
