# Genix Chat – Cloudflare backend (`worker/`)

Replaces the Express + Socket.IO server in `../server` (kept only as a legacy reference).
Hono on Cloudflare Workers, Durable Objects for realtime, Drizzle on your existing Neon database.
Same REST API, same Socket.IO event contract, same cookie auth – the React client is unchanged
apart from one line (`transports: ["websocket"]`).

## Deploy (all free tier)

Prerequisites: a free Cloudflare account, Node 20+, your existing Neon connection string.

```bash
cd worker
npm install
npx wrangler login

# 1. Check the Neon database (read-only SELECTs)
DATABASE_URL='postgresql://...neon.tech/...?sslmode=require' node scripts/verify-db.mjs

# 2. Secrets
npx wrangler secret put DATABASE_URL          # your Neon connection string
npx wrangler secret put ROOM_PASSWORD_PEPPER  # MUST equal the value used on Render, or existing
                                              # room passwords and login hashes will not verify
npx wrangler secret put JWT_SECRET            # >= 32 chars; reuse the Render value to keep
                                              # sessions signed in, or pick a new one (everyone re-logs in)

# 3. Allowed frontend origin(s): edit wrangler.jsonc -> vars.CLIENT_ORIGINS
#    e.g. "https://your-app.vercel.app" (comma-separate several, no trailing slash)

# 4. Deploy
npx wrangler deploy        # prints https://genix-chat-api.<your-subdomain>.workers.dev
```

Frontend (Vercel): set `VITE_API_TARGET=https://genix-chat-api.<your-subdomain>.workers.dev`
(no trailing slash) in Project Settings → Environment Variables, then redeploy (read at build time).

No database migration is needed or run: the Worker uses the existing tables as they are and only
reads/writes rows. Nothing destructive happens to Neon.

## Local development

```bash
cp .dev.vars.example .dev.vars        # edit values
DATABASE_URL=postgresql://genix:genix@localhost:5432/genix node scripts/local-neon-proxy.mjs  # plain local Postgres → Neon HTTP shim
npx wrangler dev
npm test          # unit + e2e tests (e2e need wrangler dev, the proxy and Postgres running)
npm run typecheck
```

## How it maps to the old server

| Old (Render) | New (Cloudflare) |
|---|---|
| Express routes | Hono routes, same paths/validation/error codes |
| Prisma | Drizzle + Neon HTTP driver (Prisma is too heavy for the 10 ms CPU / 3 MiB limits) |
| argon2 (native) | `@noble/hashes` Argon2id in a Durable Object (verifies existing hashes; the pepper is honoured) |
| Socket.IO server | Engine.IO v4/Socket.IO v5 over WebSocket in one Hub Durable Object (hibernation API); works with the stock `socket.io-client` |
| In-memory rooms/messages | Same runtime classes, inside the Hub (messages are still never stored in the DB) |
| express-rate-limit | Guard Durable Object (failure limits + account lockout) |
| Session purge job | Cron trigger, daily |

Join and invite redemption are single atomic SQL batches, so capacity and single-use limits hold
under concurrent requests (covered by tests).

See `PRODUCTION-REVIEW.md` for the pre-deployment review and checklist.

## Free-tier limitations (please read)

- **Chat messages live in memory** (by design, as before), capped at 12,000 live messages in total (a Durable Object has 128 MB of RAM; see `PRODUCTION-REVIEW.md`). If the Hub Durable Object is evicted or you
  redeploy, in-flight messages disappear and clients reconnect and re-enter their rooms automatically.
  Render had the same behaviour on restart.
- **Daily caps**: 100,000 Worker requests/day and 100,000 Durable Object requests/day; WebSocket
  messages count 1:20 toward the DO request total (≈ 2M socket messages/day). The Hub is kept resident
  by a 5 s ping tick, using about 11k of the 13k GB-s/day duration allowance – fine for a small
  community, but a heavily used deployment would exceed the free tier and the service would stop until
  the daily reset.
- **CPU**: Workers get 10 ms CPU per request. Argon2 is therefore done in a Durable Object (30 s budget);
  login/signup take a few hundred ms.
- **Broad per-IP limiter (300/min)** is per Worker isolate, i.e. best-effort. Brute-force protection on
  login/join/invite (the part that matters) is global and durable through the Guard DO.
- **Cookies**: the frontend (vercel.app) and the API (workers.dev) are different sites, so the session
  cookie is third-party (`SameSite=None; Secure`). Chrome/Edge accept this; Safari and Firefox block or
  partition third-party cookies, which can break login there. This was already true for Render. The
  fix is to serve both under one registrable domain (a custom domain you own; a Worker route such as
  `api.yourdomain.com` is free on Cloudflare) and set `COOKIE_SAMESITE` to `lax`.
- **Neon** scales to zero: the first request after idle may take ~1 s.
- Not verifiable offline: that hibernation wake-ups get fresh subrequest budgets per event (documented
  Cloudflare behaviour). Everything else was tested in real `workerd` via `wrangler dev`.
