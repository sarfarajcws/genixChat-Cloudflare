/*
 * Genix service worker — installable app shell ONLY.
 *
 * PRIVACY (non-negotiable): this worker never caches, stores or even intercepts
 *   - /api/* responses (rooms, members, sessions, auth, profiles, avatars, invites),
 *   - Socket.IO traffic (/socket.io/*) — i.e. no chat messages, ever,
 *   - any cross-origin request (the API usually lives on another origin),
 *   - any non-GET request.
 * It caches only static, public build files (hashed JS/CSS, fonts, icons, the manifest) and the
 * static index.html shell so the app can open offline and show a "disconnected" state.
 *
 * The build (vite.config.js → genixServiceWorker) replaces __GENIX_BUILD__ and __GENIX_PRECACHE__.
 */
/* eslint-env serviceworker */
const VERSION = "__GENIX_BUILD__";
const PRECACHE = self.__GENIX_PRECACHE__ || [];
const CACHE = `genix-shell-${VERSION}`;
const SHELL = "/index.html";

const STATIC_PATH = /^\/(assets\/|icons\/|favicon\.svg$|manifest\.webmanifest$)/;
const NEVER = /^\/(api|socket\.io)(\/|$)/;

/**
 * Decides how a request is handled:
 *  "shell"  → navigation: network first, fall back to the cached static index.html (never cached from the network)
 *  "static" → public build asset: cache first
 *  "bypass" → not touched by the service worker at all (browser default networking)
 */
function classify(request) {
  if (request.method !== "GET") return "bypass";
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return "bypass";
  if (NEVER.test(url.pathname)) return "bypass";
  const accept = request.headers.get("accept") || "";
  if (request.mode === "navigate" || (request.destination === "document") || accept.includes("text/html")) return "shell";
  if (STATIC_PATH.test(url.pathname) && !url.search) return "static";
  return "bypass";
}

self.__genix = { classify, CACHE, SHELL, PRECACHE };

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll([SHELL, ...PRECACHE]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("genix-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const kind = classify(event.request);
  if (kind === "bypass") return;

  if (kind === "shell") {
    // Network first so deployments show up immediately; offline → static shell.
    event.respondWith(fetch(event.request).catch(() => caches.match(SHELL)));
    return;
  }

  event.respondWith(
    caches.match(event.request).then(
      (hit) =>
        hit ||
        fetch(event.request).then((response) => {
          // Only complete, same-origin, public build files are ever written to the cache.
          if (response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(event.request, copy));
          }
          return response;
        }),
    ),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

// Future push notifications would be handled here ("push" / "notificationclick"). Notification
// payloads must never contain message content; see README "PWA behaviour".
