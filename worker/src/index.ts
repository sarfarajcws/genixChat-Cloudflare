import { createApp } from "./app";
import { getConfig } from "./config";
import { createDb } from "./db/client";
import { Passwords } from "./password/client";
import { logError } from "./securityLog";
import { purgeEndedSessions } from "./services/session.service";
import type { Env } from "./types";

export { GuardDO } from "./do/GuardDO";
export { HasherDO } from "./do/HasherDO";
export { HubDO } from "./do/HubDO";

const app = createApp();

export default {
  fetch: app.fetch,

  /** Daily housekeeping (cron trigger in wrangler.jsonc): delete session rows that ended > 1 day ago. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        const cfg = getConfig(env);
        const deps = { cfg, db: createDb(cfg), passwords: new Passwords(env.HASHER), waitUntil: ctx.waitUntil.bind(ctx) };
        const removed = await purgeEndedSessions(deps);
        console.log(JSON.stringify({ level: "info", event: "sessions_purged", count: removed }));
      })().catch((err) => logError("cron purge", err)),
    );
  },
} satisfies ExportedHandler<Env>;
