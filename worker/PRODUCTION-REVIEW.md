# Production-readiness review – Cloudflare backend (pre-deployment)

Scope: Durable Object lifecycle, heartbeat, hibernation, memory retention, concurrency, Free-plan limits.
Verified against Cloudflare's current docs (DO pricing/limits) and Neon's Free-plan FAQ, plus tests in
real `workerd` (50 e2e/unit tests, including a 55 s idle heartbeat test). Nothing has been deployed.

## 1. Fixes applied (4 small changes; behaviour and privacy model unchanged)

| # | Risk found | Fix |
|---|---|---|
| 1 | **Quota + database drain from the client's 30 s room-list poll.** `useRooms` re-fetched `/api/rooms` every 30 s per visible tab. Each tick = 1 Worker request + 1 Hub RPC (2 of your 100k/day requests) + several Neon queries. ~35 tabs left open for a day would exhaust the Worker quota, and a single forgotten tab keeps Neon awake 24/7 (Neon Free = 100 CU-hours/month; always-on at 0.25 CU ≈ 180 → compute suspended mid-month = full outage). | `client/src/hooks/useRooms.js`: the poll now runs **only while the socket is disconnected**. While connected, the server already pushes `rooms:changed`, `room:deleted`, `room:removed`, presence and a refresh on every (re)connect; tab-focus refresh is kept. |
| 2 | **Memory exhaustion → Hub eviction → every chat lost and every client dropped.** Measured heap per buffered message: ~1 KB (80 chars), 2.9 KB (2000 ASCII), 4.9 KB (2000 emoji). The old global cap of 50,000 messages could reach ~245 MB; a Durable Object has 128 MB total (runtime included). A single authenticated abuser filling a few rooms could crash the Hub. | Default `MESSAGE_RUNTIME_MAX_TOTAL` 50,000 → **12,000** (worst case ≈ 59 MB, typical ≈ 12 MB). Oldest messages of the largest room are trimmed with the existing `message:expired reason:"memory"` flow. Per-room cap (5000) unchanged. Override with that var if you measure more headroom. |
| 3 | **Dangling connection record.** Server-initiated disconnects (session revoked/expired) left an entry in the Hub's connection map until the next failed ping (self-healed within ~25 s, but delayed `stopTick`). | `HubDO`: the socket's disconnect hook now releases the record and stops the ping timer when the last connection goes. |
| 4 | **Silent misconfiguration.** Deploying with the placeholder `CLIENT_ORIGINS` makes every browser call fail CORS. | `config.ts` refuses to start in production if `CLIENT_ORIGINS` still contains `YOUR-APP`, with a clear message. |

## 2. Verified OK (no change needed)

- **Heartbeat.** Engine.IO ping 20 s / timeout 20 s (client watchdog 40 s), well under Cloudflare's ~100 s idle-WebSocket cutoff. A real client idled 55 s, saw ≥2 pings, stayed connected, and could still send.
- **Hibernation vs. ephemerality.** The Hub *must not* hibernate while anyone is connected: a hibernated DO is evicted from memory, which would destroy the in-memory chats. The 5 s ping tick keeps it resident, so duration is billed wall-clock while ≥1 socket exists. The hibernation API is still used for its per-message CPU/subrequest budgets. With 0 sockets the timer stops and the object can sleep. Do not "optimise" the tick away with alarms.
- **Duration budget.** 128 MB × 86,400 s = 10,800 GB-s/day if someone is connected all day (83% of the 13,000 free). Remaining ≈ 2,200 GB-s covers Hasher/Guard objects (roughly 1.4 GB-s per login, estimated). Fine for a small community; see monitoring below.
- **Request accounting.** Incoming WebSocket messages bill 20:1; outgoing frames and protocol pings are free. Pong ≈ 216 DO-request-equivalents per client-day (20 s interval). Not worth changing; raising the interval trades away dead-connection detection and mobile NAT keep-alive.
- **Concurrency.** Single-threaded Hub; `message:send/edit/delete/react/typing` have no `await` before they publish, so per-connection ordering is preserved. `room:enter` awaits the DB but re-checks membership afterwards (kick/ban race closed). Joins/invites are atomic SQL batches (tested with parallel redeemers). Fan-out sends are individually try/caught, so one dead socket cannot block others.
- **Retained state.** Channels, session registry, rate limiter (bounded `maxKeys`), recent-joins (pruned), Guard maps (20k cap, swept) all have bounds. No per-message timers (one expiry timer per room).
- **Reconnect storm** after a Hub restart: ~5 cheap requests per client; negligible against quotas.
- **Free-plan CPU.** Hub events get 30 s CPU each; Argon2 runs in Hasher objects.

## 3. Residual risks you should accept or act on (not code defects)

1. **Hub restarts wipe chats.** Every `wrangler deploy` and every Cloudflare runtime update restarts the Hub; clients reconnect automatically and re-enter rooms, but history in memory is gone (same as a Render restart). Deploy during quiet hours. Persisting messages would break the ephemeral privacy model, so it is deliberately not done.
2. **Daily quota exhaustion is an outage, not a degradation.** Past 100k Worker or DO requests (reset 00:00 UTC = 05:30 IST) calls fail until reset. Watch *Workers & Pages → Metrics* and *Durable Objects → Metrics* during the first week; a typical user-hour is roughly 30 Worker + 45 DO requests.
3. **Neon cold start** (~1 s after 5 min idle) and the 100 CU-hour/month ceiling: after fix #1 the database only wakes on real activity. Check your Neon project's usage page after a week.
4. **Region latency.** Each REST call makes 2–4 sequential Neon queries. If your Neon region is far from your users' Cloudflare edge, add `"placement": { "region": "aws:<your-neon-region>" }` (e.g. `aws:ap-southeast-1`) to `wrangler.jsonc`, or enable Smart Placement. Check the Neon region first; no change is needed if it is nearby.
5. **Unverifiable offline:** per-event subrequest budgets on hibernatable events (worst case here is 3 Neon queries per event, far below the 50 Free limit), and real-world DO eviction frequency.
6. **Log volume.** `observability` is on; Free plans cap retained logs per day (excess is dropped, not an outage). Set `"head_sampling_rate": 0.2` if you see drops.
7. Safari/Firefox third-party cookie limits (already documented in the README).

## 4. Pre-deployment checklist

1. `wrangler.jsonc`: set `CLIENT_ORIGINS` to the exact Vercel origin (no trailing slash). Startup now enforces this.
2. Secrets: `DATABASE_URL` (Neon *pooled* string is fine), `ROOM_PASSWORD_PEPPER` (same as Render), `JWT_SECRET`.
3. `node scripts/verify-db.mjs` against Neon.
4. Decide on `placement.region` (item 3.4).
5. Deploy off-peak; then set `VITE_API_TARGET` on Vercel and redeploy the frontend (includes the polling fix).
6. First week: check the quota dashboards above daily.
