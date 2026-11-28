/**
 * Service worker privacy tests: static assets are cached; API, Socket.IO, cross-origin,
 * authentication and non-GET traffic are never intercepted or cached.
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ORIGIN = "https://genix.example.app";

function loadWorker(source = readFileSync(path.join(root, "sw/sw.js"), "utf8")) {
  const listeners = {};
  const store = new Map(); // cache contents: url -> Response
  const puts = [];
  const cache = {
    addAll: async (urls) => urls.forEach((u) => store.set(new URL(u, ORIGIN).href, new Response("precached"))),
    put: async (req, res) => {
      puts.push(typeof req === "string" ? req : req.url);
      store.set(typeof req === "string" ? req : req.url, res);
    },
  };
  const caches = {
    open: async () => cache,
    keys: async () => [],
    delete: async () => true,
    match: async (req) => store.get(typeof req === "string" ? new URL(req, ORIGIN).href : req.url),
  };
  const network = [];
  const self = {
    location: new URL(ORIGIN),
    addEventListener: (type, fn) => (listeners[type] = fn),
    skipWaiting: () => {},
    clients: { claim: async () => {} },
  };
  const context = vm.createContext({
    self,
    caches,
    URL,
    Response,
    Request,
    Headers,
    console,
    fetch: async (req) => {
      network.push(req.url);
      // Browsers mark same-origin network responses as type "basic".
      return Object.defineProperty(new Response("network body", { status: 200, headers: { "content-type": "text/plain" } }), "type", { value: "basic" });
    },
  });
  vm.runInContext(source, context);
  return { self, listeners, store, puts, network };
}

/** Dispatches a fetch event; resolves to { intercepted, response }. */
async function dispatch(worker, url, init = {}) {
  let responded = null;
  const request = new Request(new URL(url, ORIGIN), init);
  worker.listeners.fetch({ request, respondWith: (p) => (responded = p) });
  if (!responded) return { intercepted: false };
  const response = await responded;
  await new Promise((r) => setTimeout(r, 0)); // let async cache.put settle
  return { intercepted: true, response };
}

let worker;
beforeEach(() => {
  worker = loadWorker();
});

describe("service worker: never touches private traffic", () => {
  const privateUrls = [
    "/api/auth/me",
    "/api/auth/login",
    "/api/rooms",
    "/api/rooms/123456",
    "/api/sessions",
    "/api/users/3f1d2c4b-1111-4222-8333-444455556666/avatar?v=2",
    "/api/invites/preview",
    "/api",
    "/socket.io/?EIO=4&transport=polling&t=abc",
    "/socket.io/?EIO=4&transport=websocket",
  ];

  for (const url of privateUrls) {
    test(`bypasses ${url}`, async () => {
      assert.equal(worker.self.__genix.classify(new Request(ORIGIN + url)), "bypass");
      const { intercepted } = await dispatch(worker, url);
      assert.equal(intercepted, false, "not intercepted — browser networking only");
      assert.deepEqual(worker.puts, [], "nothing cached");
    });
  }

  test("bypasses the cross-origin API (Vercel frontend → Render backend)", async () => {
    for (const url of ["https://genix-api.onrender.com/api/rooms", "https://genix-api.onrender.com/socket.io/?EIO=4", "https://cdn.example.com/assets/x.js"]) {
      assert.equal((await dispatch(worker, url)).intercepted, false, url);
    }
    assert.deepEqual(worker.puts, []);
  });

  test("bypasses every non-GET request, even to static paths", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      assert.equal((await dispatch(worker, "/assets/index-abc.js", { method, body: method === "GET" ? undefined : "x" })).intercepted, false);
      assert.equal((await dispatch(worker, "/api/rooms", { method, body: "{}" })).intercepted, false);
    }
    assert.deepEqual(worker.puts, []);
  });

  test("navigations are served network-first and NEVER written to the cache", async () => {
    const { intercepted, response } = await dispatch(worker, "/r/123456", { headers: { accept: "text/html" } });
    assert.equal(intercepted, true);
    assert.equal(await response.text(), "network body");
    assert.deepEqual(worker.puts, [], "rendered pages are never cached");
  });
});

describe("service worker: caches only the static app shell", () => {
  test("hashed build assets are cached on first use and served from cache afterwards", async () => {
    const first = await dispatch(worker, "/assets/index-D7Do7ZBI.js");
    assert.equal(first.intercepted, true);
    assert.deepEqual(worker.puts, [`${ORIGIN}/assets/index-D7Do7ZBI.js`]);
    worker.network.length = 0;
    const second = await dispatch(worker, "/assets/index-D7Do7ZBI.js");
    assert.equal(await second.response.text(), "network body");
    assert.deepEqual(worker.network, [], "served from cache");
  });

  test("icons, favicon and manifest are static; query-string variants are not cached", async () => {
    for (const url of ["/icons/icon-192.png", "/favicon.svg", "/manifest.webmanifest"]) {
      assert.equal(worker.self.__genix.classify(new Request(ORIGIN + url)), "static", url);
    }
    assert.equal(worker.self.__genix.classify(new Request(`${ORIGIN}/assets/x.js?token=abc`)), "bypass");
    assert.equal(worker.self.__genix.classify(new Request(`${ORIGIN}/some/other/file.json`)), "bypass");
  });

  test("offline: navigation falls back to the precached static shell (no chat data inside)", async () => {
    const shell = "<!doctype html><div id=root></div>";
    let onFetch;
    const ctx = vm.createContext({
      self: { location: new URL(ORIGIN), addEventListener: (t, fn) => t === "fetch" && (onFetch = fn), skipWaiting() {}, clients: { claim: async () => {} } },
      caches: { open: async () => ({}), keys: async () => [], delete: async () => true, match: async (r) => (r === "/index.html" ? new Response(shell) : undefined) },
      URL,
      Response,
      Request,
      Headers,
      fetch: async () => {
        throw new TypeError("offline");
      },
    });
    vm.runInContext(readFileSync(path.join(root, "sw/sw.js"), "utf8"), ctx);
    let result;
    onFetch({ request: new Request(`${ORIGIN}/r/123456`, { headers: { accept: "text/html" } }), respondWith: (p) => (result = p) });
    assert.equal(await (await result).text(), shell);
  });
});

describe("service worker: build output", () => {
  const dist = path.join(root, "dist/sw.js");
  test("the built worker precaches only static files (skipped if not built yet)", { skip: !existsSync(dist) }, () => {
    const built = readFileSync(dist, "utf8");
    assert.equal(built.includes('const VERSION = "__GENIX_BUILD__"'), false, "version injected");
    const match = built.match(/const PRECACHE = (\[.*?\]);/s);
    assert.ok(match, "precache list injected");
    const list = JSON.parse(match[1]);
    assert.ok(list.length > 0);
    for (const url of list) {
      assert.match(url, /^\/(assets\/|icons\/|favicon\.svg$|manifest\.webmanifest$)/, url);
      assert.equal(/api|socket/i.test(url), false, url);
    }
  });
});
