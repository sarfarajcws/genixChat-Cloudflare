/**
 * Repository privacy scan (client): no browser persistence of messages, no analytics,
 * Cache API only inside the service worker, no secrets baked into the bundle.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function files(dir, exts) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return files(p, exts);
    return exts.some((e) => p.endsWith(e)) ? [p] : [];
  });
}

const source = [...files(path.join(root, "src"), [".js", ".jsx"]), ...files(path.join(root, "sw"), [".js"]), path.join(root, "index.html")];
// Comments may *mention* forbidden APIs (to document that they're not used); scan code only.
const code = (p) =>
  readFileSync(p, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1")
    .replace(/<!--[\s\S]*?-->/g, "");

describe("client privacy scan", () => {
  test("no localStorage / sessionStorage / IndexedDB / document.cookie anywhere", () => {
    for (const f of source) {
      const c = code(f);
      for (const api of [/\blocalStorage\b/, /\bsessionStorage\b/, /\bindexedDB\b/i, /\bdocument\.cookie\b/, /\bopenDatabase\b/]) {
        assert.equal(api.test(c), false, `${path.relative(root, f)} uses ${api}`);
      }
    }
  });

  test("the Cache API is used only by the service worker", () => {
    for (const f of source) {
      if (f.includes(`${path.sep}sw${path.sep}`)) continue;
      assert.equal(/\bcaches\.(open|match|keys)\b/.test(code(f)), false, `${path.relative(root, f)} uses the Cache API`);
    }
  });

  test("no analytics, trackers or third-party scripts", () => {
    const trackers = /google-analytics|googletagmanager|gtag\(|segment\.(io|com)|mixpanel|amplitude|hotjar|posthog|plausible|sentry|datadog|fullstory|clarity\.ms/i;
    for (const f of source) assert.equal(trackers.test(code(f)), false, path.relative(root, f));
    const html = readFileSync(path.join(root, "index.html"), "utf8");
    assert.equal(/<script[^>]+src="https?:/i.test(html), false, "no external scripts");
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).join(" ");
    assert.equal(trackers.test(deps), false, "no analytics dependencies");
  });

  test("message content is never logged by the client", () => {
    for (const f of source) {
      const c = code(f);
      assert.equal(/console\.(log|info|debug|warn|error)\(/.test(c), false, `${path.relative(root, f)} logs to the console`);
    }
  });

  test("invite tokens travel in the URL fragment and JSON bodies, never in API paths", () => {
    const invites = code(path.join(root, "src/api/invites.js"));
    assert.match(invites, /body: \{ token \}/);
    assert.equal(/\/invites\/\$\{/.test(invites), false);
    const dialog = code(path.join(root, "src/components/room/InvitesDialog.jsx"));
    assert.match(dialog, /\/invite#\$\{token\}/);
  });

  test("no secrets in the built bundle (skipped if not built)", { skip: !existsSync(path.join(root, "dist")) }, () => {
    for (const f of files(path.join(root, "dist"), [".js", ".html"])) {
      const c = readFileSync(f, "utf8");
      assert.equal(/JWT_SECRET|ROOM_PASSWORD_PEPPER|DATABASE_URL|postgres(ql)?:\/\//.test(c), false, path.relative(root, f));
    }
  });
});
