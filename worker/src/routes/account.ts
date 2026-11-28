import { Hono } from "hono";
import { z } from "zod";
import { LIMITS } from "../constants";
import { clearSessionCookie, readJson, requireAuth, validBody, validParams, type AppEnv } from "../context";
import { AppError, Errors } from "../errors";
import { FAILURE_LIMITS, countLimit, rule } from "../middleware/limits";
import * as inviteService from "../services/invite.service";
import * as profileService from "../services/profile.service";
import * as sessionService from "../services/session.service";
import { toRoomLite } from "../services/room.service";
import { inviteTokenSchema, profileUpdateSchema, sessionParamsSchema, userParamsSchema } from "../validation/schemas";
import { parseOrThrow } from "../validation/validate";

/** /api/sessions — device management */
const sessions = new Hono<AppEnv>();
sessions.use("*", requireAuth);
sessions.use("*", async (c, next) => {
  await countLimit(c, "session", c.var.user.id);
  await next();
});
sessions.get("/", async (c) => c.json({ sessions: await sessionService.listSessions(c.var.deps, c.var.user.id, c.var.session.id) }));
sessions.post("/revoke-others", async (c) => {
  const revoked = await sessionService.revokeOtherSessions(c.var.deps, c.var.user.id, c.var.session.id);
  await c.var.hub.disconnectSessions(revoked, "revoked");
  return c.json({ revoked });
});
sessions.delete("/:id", async (c) => {
  const { id } = validParams(c, sessionParamsSchema);
  await sessionService.revokeSession(c.var.deps, c.var.user.id, id);
  await c.var.hub.disconnectSessions([id], "revoked");
  if (id === c.var.session.id) clearSessionCookie(c);
  return c.body(null, 204);
});

/** /api/profile — the signed-in user's own profile */
const profile = new Hono<AppEnv>();
profile.use("*", requireAuth);
profile.use("*", async (c, next) => {
  await countLimit(c, "profile", c.var.user.id);
  await next();
});
profile.patch("/", async (c) => {
  const body = parseOrThrow(profileUpdateSchema, await readJson(c));
  const user = await profileService.updateProfile(c.var.deps, c.var.user.id, body);
  await c.var.hub.onProfileChanged(user);
  return c.json({ user });
});
profile.put("/avatar", async (c) => {
  const declared = c.req.header("content-type")?.split(";")[0].trim();
  const length = Number(c.req.header("content-length") ?? 0);
  if (length > LIMITS.AVATAR_MAX_BYTES) throw new AppError(413, "PAYLOAD_TOO_LARGE", "Request body too large");
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  const body = declared?.startsWith("image/") ? bytes : new Uint8Array(0);
  const user = await profileService.setAvatarImage(c.var.deps, c.var.user.id, body, declared);
  await c.var.hub.onProfileChanged(user);
  return c.json({ user });
});
profile.delete("/avatar", async (c) => {
  const user = await profileService.removeAvatarImage(c.var.deps, c.var.user.id);
  await c.var.hub.onProfileChanged(user);
  return c.json({ user });
});

/** /api/users — other users, visible only to people who share a room with them */
const users = new Hono<AppEnv>();
users.use("*", requireAuth);
users.get("/:userId", async (c) => {
  const { userId } = validParams(c, userParamsSchema);
  return c.json({ user: await profileService.getPublicProfile(c.var.deps, c.var.user.id, userId) });
});
/** Serves an avatar with a fixed, validated image type and a locked-down CSP. */
users.get("/:userId/avatar", async (c) => {
  const { userId } = validParams(c, userParamsSchema);
  const { data, mime } = await profileService.getAvatarImage(c.var.deps, c.var.user.id, userId);
  const res = c.body(data as unknown as ArrayBuffer, 200, {
    "Content-Type": mime,
    "Content-Length": String(data.length),
    "Cache-Control": "private, max-age=86400",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": "inline",
  });
  return res;
});

/** /api/invites — token-based preview and redemption (token in the JSON body only) */
const invites = new Hono<AppEnv>();
const tokenBody = z.object({ token: inviteTokenSchema });
invites.use("*", requireAuth);

/** Failed invite attempts (any error) count against a per-user budget; successes never do. */
async function withInviteLimit<T>(c: Parameters<typeof countLimit>[0], run: () => Promise<T>): Promise<T> {
  const rules = [rule(`invite:${c.var.user.id}`, FAILURE_LIMITS.invite)];
  if ((await c.var.guard.check(rules)).blocked === 0) throw Errors.rateLimited(FAILURE_LIMITS.invite.message);
  try {
    return await run();
  } catch (err) {
    if (err instanceof AppError) await c.var.guard.fail(rules);
    throw err;
  }
}

invites.post("/preview", (c) =>
  withInviteLimit(c, async () => {
    const { token } = await validBody(c, tokenBody);
    return c.json(await inviteService.previewInvite(c.var.deps, c.var.user.id, token));
  }),
);

invites.post("/accept", (c) =>
  withInviteLimit(c, async () => {
    const { token } = await validBody(c, tokenBody);
    const { room, summary, joined } = await inviteService.acceptInvite(c.var.deps, c.var.user.id, token);
    if (joined) {
      const lite = toRoomLite(room);
      await c.var.hub.onMemberJoined(lite, c.var.user);
      await c.var.hub.onInvitesChanged(lite);
    }
    return c.json({ room: summary, alreadyMember: !joined }, joined ? 201 : 200);
  }),
);

export const accountRoutes = { sessions, profile, users, invites };
