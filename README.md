> **Backend migration (Cloudflare):** the backend now lives in [`worker/`](worker/README.md)
> (Hono + Durable Objects + Neon). `server/` is the legacy Express server, kept for reference.
> Deployment steps are in `worker/README.md`; set `VITE_API_TARGET` on Vercel to the Worker URL.

# Genix Chat V3

A privacy-first, ephemeral realtime chat platform. People sign up with a username and password, create or join private rooms (Room ID + password, or an invite link) and chat in real time.

> **Messages are stored only temporarily in server memory and are not permanently stored by Genix.**
>
> Because Genix uses ephemeral in-memory messaging, server restarts, deployments, crashes, or infrastructure sleep may destroy active conversations before their configured lifetime expires. This is intentional.

**Stack:** React 19 + Vite + JavaScript + Tailwind CSS v4 · Node.js + Express 5 + Socket.IO · PostgreSQL (Neon) + Prisma 7 · JWT (with server-side sessions) in HTTP-only cookies · Argon2id · Zod

---

## What's new in V3

| Area | V3 |
| --- | --- |
| Identity | Display names, preset or uploaded avatars (≤ 64 KB, stored in Postgres), profile cards, online / away / offline presence per room. Usernames stay immutable. |
| Sessions | Every login is a `sessions` row. Logout revokes it server-side; "Profile & devices" lists devices, signs out one or all others, and revoked devices are disconnected from Socket.IO immediately. |
| Messaging | Reply, reactions, edit own (no history), delete own (admin can moderate), copy, clickable links with domain chips, typing indicator, unread divider, jump to latest, multi-select + copy, context menu, bottom sheets, keyboard shortcuts, runtime-only search. |
| Disappearing messages 2.0 | Per-room lifetime: until everyone leaves · 5 min · 1 h · 24 h · custom (1 min – 7 days). Server-authoritative, one timer per room, 15-second empty-room grace period. |
| Invites | Reusable, one-time, N-use and expiring links; revoke; invite-only rooms (no password needed). Only SHA-256 token hashes are stored. |
| Security | Per-account brute-force lockout, CSRF header + Origin checks, Socket.IO rate limits and flood guard, security headers on API and Vercel, redacted structured security logs. |
| PWA | Manifest, icons, service worker that caches the static app shell only, offline shell, reconnect UI, installable. |
| UI | Mobile-first room screen, members drawer, bottom sheets, desktop member/search side panel, virtual-window message list for long chats. |

---

## Quick start (development)

Requirements: Node.js 20.19+ (22 recommended) and PostgreSQL 14+.

```bash
# 1. Database (or use your own Postgres)
docker compose up -d

# 2. Install
npm run install:all

# 3. Configure the server
cp server/.env.example server/.env
#    then set JWT_SECRET and ROOM_PASSWORD_PEPPER to long random values:
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

# 4. Create / upgrade the tables
npm run db:migrate

# 5. Run (two terminals)
npm run dev:server     # API + Socket.IO on http://localhost:4000
npm run dev:client     # Vite on http://localhost:5173 (proxies /api and /socket.io)
```

Open http://localhost:5173.

## Tests

```bash
npm test               # server + client
npm run test:server    # integration + unit tests (needs DATABASE_URL; creates and removes its own data)
npm run test:client    # reducer, links/formatting, service-worker privacy, repository privacy scan
```

The server suite covers: auth, sessions (creation, logout revocation, revoke one/others, expiry, V2-token rejection), profiles and avatars, rooms (create/join/leave/kick/ban/unban/delete/settings/capacity), invites (one-time, reusable, max uses, expiry, revoke, bans, full rooms, concurrent redemption), messaging (send/reply/edit/delete/reactions/typing/search/history), ephemerality (every lifetime, grace period, reconnect during grace, restart destruction, memory guard, a scan of every database column for message content), security (CSRF, cross-origin, socket authorization, malformed payloads, brute force, rate limits, log redaction) and multi-device presence — plus all V2 tests.

---

## Architecture

```
server/
  prisma/              schema + migrations (metadata only — no message model)
  src/
    config/            env validation, constants (limits, socket rate limits)
    controllers/       HTTP handlers (auth, sessions, profile, rooms, invites)
    routes/            /api/auth, /api/sessions, /api/profile, /api/users, /api/rooms, /api/invites
    services/          business rules + authorization (auth, session, profile, room, invite)
    realtime/
      runtime/         RoomRuntimeManager, RoomRuntime, MessageBuffer, SessionRegistry  ← all ephemeral state
      handlers/        Socket.IO room + message handlers
      roomRuntime.js   facade tying the runtime to broadcasts
      socket.js        handshake auth (session cookie), flood guard, session expiry
    middleware/        auth, CSRF/origin/JSON checks, rate limits, brute force, errors
    utils/             jwt, cookies, tokens, avatar validation, device labels, security log
  tests/
client/
  src/
    pages/             Login, Signup, Home, Room, Settings (profile & devices), Invite
    components/        ui/, layout/, home/, room/, icons/
    state/roomReducer  pure room state (unit-tested)
    context/ hooks/ api/ lib/ utils/
  sw/sw.js             service worker source (build injects the precache list)
  scripts/             icon generator
  tests/
```

### Data model (PostgreSQL = persistent metadata only)

| Table | Purpose |
| --- | --- |
| `users` | username (immutable), password hash, optional `display_name`, `avatar_preset`, small `avatar_data` (≤ 64 KB, CHECK-enforced), `avatar_mime`, `avatar_version` |
| `sessions` | one row per signed-in device: coarse `device_label`, `created_at`, `last_seen_at`, `expires_at`, `revoked_at`. No token, full user agent or IP. |
| `rooms` | Room ID, name, capacity, owner, nullable peppered password hash, `message_ttl_seconds`, `invite_only` |
| `room_members`, `room_bans` | as in V2 |
| `room_invites` | SHA-256 `token_hash`, `max_uses`, `use_count`, `expires_at`, `revoked_at`. Who redeemed an invite is not recorded. |

There is **no** Message, MessageHistory, ChatLog, Conversation, Reaction or Typing table.

### Runtime (server memory = ephemeral conversation state)

`RoomRuntimeManager` owns one `RoomRuntime` per active room:

- **presence** `userId → Map<socketId, { away }>` — one user on many devices is one online user; offline only when the last socket leaves; away only when every device is away.
- **messages** an insertion-ordered `MessageBuffer`: `{ id, userId, text, createdAt, expiresAt, editedAt, replyToId, reactions: Map<emoji, Set<userId>> }`.
- **typing** per-user timers; **settings snapshot** (owner, name, lifetime); **expiry timer**; **empty-room grace timer**.
- `dispose()` is the single teardown path (clears messages, typing, every timer and socket references). `disposeAll()` runs on shutdown.

`SessionRegistry` maps `sessionId → Set<socketId>` so revoking a session disconnects its sockets instantly.

### Runtime message lifecycle

1. A message gets `expiresAt = createdAt + lifetime` on the **server** (client values are ignored); "until everyone leaves" rooms use `null`.
2. Expiry times are monotonic in buffer order (a shorter new lifetime also caps existing messages; a longer one never extends them), so each room needs **one** timer for the oldest message — no per-message timers.
3. On expiry the message is removed from memory, clients get `message:expired`, and it disappears from search. Replies keep only `replyToId`; their preview is resolved live, so a reply shows "Original message expired" once the parent is gone.
4. When the last unique user leaves, a **15-second grace period** starts (`EMPTY_ROOM_GRACE_MS`). Anyone re-entering cancels it (a page refresh doesn't erase the chat). If nobody returns, the runtime is disposed and every message is destroyed — **regardless of the configured lifetime**, which is only a maximum.
5. Someone opening the room later never receives destroyed messages. Server restart / sleep / deploy destroys all runtimes.

**Memory guards (Render Free safety, not product limits):** `MESSAGE_RUNTIME_MAX_PER_ROOM` (default 5000) drops a room's oldest runtime messages beyond it; `MESSAGE_RUNTIME_MAX_TOTAL` (default 50 000) trims the largest room first; `RUNTIME_MAX_ROOMS` (default 5000) answers `SERVER_BUSY` instead of growing unbounded; `SNAPSHOT_MESSAGE_LIMIT` (default 500) bounds what a device receives on entering (older in-memory messages load on scroll). Messages are capped at 2,000 characters; sending is limited to 20 messages per 10 s per user.

### Realtime event contract

Client → server (always with an acknowledgement `{ ok, … } | { ok: false, error: { code, message } }`):
`room:enter`, `room:exit`, `message:send` (`replyToId?`), `message:edit`, `message:delete`, `reaction:toggle`, `message:search`, `message:history`, `typing:set`, `presence:set`, `chat:clear` (admin).

Server → client: `message:new`, `message:edited`, `message:deleted`, `message:expired`, `reaction:update`, `chat:cleared`, `typing:update`, `room:presence` (`onlineUserIds`, `awayUserIds`), `room:members`, `room:member-updated`, `room:settings`, `room:removed`, `room:deleted`, `room:bans-changed` / `room:invites-changed` (admin only), `rooms:changed`, `session:expired`, `session:revoked`.

Every room-scoped event is authorized on the server from the socket's verified room entry and the authenticated session; admin events re-check the database. Identity never comes from payloads.

---

## Privacy model

- Messages exist only in `RoomRuntime` memory. Never in PostgreSQL, files, Render disk, logs, analytics, Redis, cloud storage, `localStorage`, `sessionStorage`, IndexedDB or the Cache API. Tests scan every database column for message content and the client source for browser storage use.
- Edits keep no history; deletes remove the message object; reactions and typing are runtime-only; search covers only what's in memory.
- The client keeps messages in React state only; leaving, reloading or closing the tab drops them. Drafts are never persisted.
- Security logs are structured and allow-listed: they never contain messages, passwords, JWTs, cookies or invite tokens (redaction is tested).
- Link previews are derived from the URL text only (domain + path). Neither the server nor the client fetches URLs from messages (no SSRF, no leaking links to third parties).
- Profiles show only display name, username, avatar, room presence, role and month-precision "on Genix since".

## Security model

- **Sessions:** JWT (HS256, audience `genix-v3`) carries `sub` + `sid`; every request and socket handshake checks the `sessions` row (not revoked, not expired, matching user). Logout revokes; "sign out other devices" revokes the rest; sockets of revoked sessions disconnect immediately and expire with their session.
- **Passwords:** Argon2id; room passwords additionally peppered. Unknown usernames cost the same Argon2 time. **Per-account lockout** after 5 failures with exponential backoff (up to 15 min), keyed by username string so it can't reveal which accounts exist; plus per-IP limits.
- **Cross-site protection** (production uses `SameSite=None` across Vercel → Render): state-changing requests must carry `X-Genix-Client: web` (only settable cross-origin after a CORS preflight that succeeds for `CLIENT_ORIGINS` only), must pass the `Origin` check, and must be JSON. Socket.IO upgrades check `Origin`.
- **Rate limits:** HTTP (API, login, signup, join, invites, admin, profile, sessions) and Socket.IO per user (enter, typing, messages, edits/reactions, search, history, presence, admin) plus a per-connection flood guard that drops abusive sockets.
- **Headers:** Helmet on the API (CSP, HSTS in production, no-referrer, frame-ancestors none, Permissions-Policy); `client/vercel.json` sets CSP, HSTS, nosniff, X-Frame-Options, Referrer-Policy, COOP and Permissions-Policy for the frontend.
- **Invites:** 256-bit random tokens; only SHA-256 hashes stored; the link is `/invite#<token>` — the fragment is never sent to any server, so tokens don't appear in Vercel/Render access logs — and the token is sent to the API only in JSON bodies. Redemption locks the invite and room rows (usage limits and capacity hold under concurrency); bans apply.
- **Avatars:** type detected from bytes (PNG/JPEG/WebP only, never SVG), must match the declared type, ≤ 64 KB, ≤ 1024 px; served with a fixed content type, `nosniff`, `default-src 'none'; sandbox`, only to users who share a room.
- **Errors:** consistent `{ error: { code, message } }`; no stack traces or internals ever reach clients.

## PWA behaviour

- Installable (manifest, maskable icons, standalone display). The service worker (`client/sw/sw.js`, emitted at build with a content-hashed precache list) caches **only** static build files, icons, the manifest and the static `index.html` shell.
- It **never intercepts** `/api/*`, `/socket.io/*`, cross-origin requests (the Render API) or non-GET requests, and never writes navigations to the cache. Tests assert this.
- Offline: the app shell opens, shows a clear disconnected state and reconnects automatically. Nothing typed or received is stored locally.
- Push notifications are prepared for (handler location documented in the worker) but not built; any future payload must not contain message content.

---

## Render Free plan considerations

- The free instance sleeps when idle and restarts on deploys — **all active conversations are erased** when that happens. The UI says lifetimes are a maximum ("up to"), and the connection banner explains slow wake-ups.
- One instance only: runtime state is per-process by design. No Redis or external store is used (adding one would change the privacy model).
- Defaults keep memory bounded for ~512 MB instances (see memory guards above). Tune via env if needed.
- `/api/health` is unchanged for Render health checks.

## Environment variables (`server/.env`)

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL (Neon) connection string |
| `JWT_SECRET` | Signs session tokens (≥ 32 chars) |
| `ROOM_PASSWORD_PEPPER` | Secret mixed into room-password hashes (≥ 32 chars) |
| `CLIENT_ORIGINS` | Comma-separated allowed browser origins (your Vercel URL) |
| `SESSION_DAYS` | Session lifetime (default 7) |
| `COOKIE_SECURE` | Force `Secure` cookies (default: on in production) |
| `COOKIE_SAMESITE` | `lax` (default), `strict` or `none` (cross-site frontend; requires Secure) |
| `TRUST_PROXY` | Reverse-proxy hops (Render: 1) |
| `PORT` | HTTP port (default 4000) |
| `EMPTY_ROOM_GRACE_MS` | Empty-room grace period (default 15000) |
| `MESSAGE_RUNTIME_MAX_PER_ROOM` | Per-room memory guard (default 5000) |
| `MESSAGE_RUNTIME_MAX_TOTAL` | Global memory guard (default 50000) |
| `RUNTIME_MAX_ROOMS` | Max active room runtimes (default 5000) |
| `SNAPSHOT_MESSAGE_LIMIT` | Messages sent on room open (default 500) |
| `SECURITY_LOG` | `true`/`false` structured security logs (default true) |

Blank values mean "use the default". Client: `VITE_API_TARGET` (build time) — see `client/.env.example`.

---

## Upgrading from V2 (migration)

The V3 migration `20260927000000_v3_sessions_profiles_invites` is **additive**: it adds columns and two tables, makes `rooms.password_hash` nullable, and adds CHECK constraints. No row is deleted or rewritten; existing rooms keep V2 behaviour (lifetime "until everyone leaves", password join, not invite-only). Do **not** reset the database.

```bash
npm --prefix server run db:migrate   # prisma migrate deploy
```

**Session migration:** V3 tokens carry a session id; V2 stateless tokens are rejected, so **every user logs in once** after the deploy. This is intentional — it's what makes logout and device revocation real.

## Production deployment

### Backend — Render (Web Service, root `server`)

- Build command: `npm ci && npx prisma migrate deploy` (or run the migration once from your machine against Neon)
- Start command: `npm start`
- Health check path: `/api/health`
- Env: `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `ROOM_PASSWORD_PEPPER`, `CLIENT_ORIGINS=https://<your-app>.vercel.app`, `COOKIE_SAMESITE=none`, `COOKIE_SECURE=true`, `TRUST_PROXY=1` (plus optional V3 runtime vars).

### Frontend — Vercel (root `client`)

- `VITE_API_TARGET=https://<your-backend>.onrender.com` (no trailing slash, no `/api`), then redeploy.
- `client/vercel.json` provides SPA rewrites (the service worker, manifest and icons are real files and are served as-is), security headers and cache rules.

Browsers that block all third-party cookies (Safari by default) won't keep a cross-site session; serving both on subdomains of one domain (e.g. `app.example.com` + `api.example.com`) avoids that, and then `COOKIE_SAMESITE=lax` works again.

### Single origin (alternative)

`npm run build` then `NODE_ENV=production npm start`: Express serves `client/dist` (including `sw.js` with `no-cache`) on the same origin as the API and WebSocket.
