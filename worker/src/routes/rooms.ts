import { Hono } from "hono";
import { requireAuth, validBody, validParams, type AppContext, type AppEnv } from "../context";
import { AppError, Errors } from "../errors";
import { FAILURE_LIMITS, clientIp, countLimit, rule } from "../middleware/limits";
import * as inviteService from "../services/invite.service";
import * as roomService from "../services/room.service";
import { toRoomLite, toRoomSummary } from "../services/room.service";
import { securityEvent } from "../securityLog";
import {
  createRoomSchema,
  inviteCreateSchema,
  inviteParamsSchema,
  joinRoomSchema,
  memberParamsSchema,
  roomParamsSchema,
  roomSettingsSchema,
} from "../validation/schemas";

/*
 * Handlers apply the persistent change through the service layer first (which performs all
 * authorization), and only then fan out realtime effects through the hub.
 */
export const roomRoutes = new Hono<AppEnv>();
roomRoutes.use("*", requireAuth);

const adminLimit = async (c: AppContext, next: () => Promise<void>) => {
  await countLimit(c, "adminAction", c.var.user.id);
  await next();
};

const presenceFn = (c: AppContext) => (ids: string[]) => c.var.hub.presence(ids);

roomRoutes.get("/", async (c) => c.json({ rooms: await roomService.listRoomsForUser(c.var.deps, c.var.user.id, presenceFn(c)) }));

roomRoutes.post("/", async (c) => {
  await countLimit(c, "createRoom", c.var.user.id);
  const body = await validBody(c, createRoomSchema);
  const room = await roomService.createRoom(c.var.deps, c.var.user.id, body);
  await c.var.hub.markRecentJoin(room.id, c.var.user.id);
  await c.var.hub.notifyRoomsChanged([c.var.user.id]);
  return c.json({ room }, 201);
});

/**
 * Room passwords are 6 digits, so failed join attempts (any error) are tightly limited per user
 * and per network. Successful joins never use up budget.
 */
roomRoutes.post("/join", async (c) => {
  const rules = [rule(`join-ip:${clientIp(c)}`, FAILURE_LIMITS.joinIp), rule(`join-user:${c.var.user.id}`, FAILURE_LIMITS.joinUser)];
  const check = await c.var.guard.check(rules);
  if (check.blocked === 0) throw Errors.rateLimited(FAILURE_LIMITS.joinIp.message);
  if (check.blocked === 1) throw Errors.rateLimited(FAILURE_LIMITS.joinUser.message);

  try {
    const body = await validBody(c, joinRoomSchema);
    const { room, memberCount, joined } = await roomService.joinRoom(c.var.deps, c.var.user.id, body);
    const lite = toRoomLite(room);
    if (joined) await c.var.hub.onMemberJoined(lite, c.var.user);
    const presence = await c.var.hub.presenceOf(room.id);
    return c.json({ room: toRoomSummary(room, c.var.user.id, memberCount, presence.onlineCount), alreadyMember: !joined }, joined ? 201 : 200);
  } catch (err) {
    if (err instanceof AppError) await c.var.guard.fail(rules);
    throw err;
  }
});

roomRoutes.get("/:code", async (c) => {
  const { code } = validParams(c, roomParamsSchema);
  return c.json(await roomService.getRoomDetails(c.var.deps, code, c.var.user.id, presenceFn(c)));
});

roomRoutes.patch("/:code", adminLimit, async (c) => {
  const { code } = validParams(c, roomParamsSchema);
  const body = await validBody(c, roomSettingsSchema);
  const { room, changes } = await roomService.updateSettings(c.var.deps, code, c.var.user.id, body);
  if (changes.length) {
    await c.var.hub.onRoomSettingsChanged(toRoomLite(room), changes, c.var.user);
    securityEvent("admin_action", { action: `settings:${changes.join(",")}`, userId: c.var.user.id, roomId: room.id });
  }
  return c.json(await roomService.getRoomDetails(c.var.deps, code, c.var.user.id, presenceFn(c)));
});

roomRoutes.post("/:code/leave", async (c) => {
  const { code } = validParams(c, roomParamsSchema);
  const room = await roomService.leaveRoom(c.var.deps, code, c.var.user.id);
  await c.var.hub.onMemberLeft(toRoomLite(room), c.var.user);
  return c.body(null, 204);
});

roomRoutes.delete("/:code", adminLimit, async (c) => {
  const { code } = validParams(c, roomParamsSchema);
  const { room, memberIds } = await roomService.deleteRoom(c.var.deps, code, c.var.user.id);
  await c.var.hub.onRoomDeleted(toRoomLite(room), memberIds);
  securityEvent("admin_action", { action: "delete_room", userId: c.var.user.id, roomId: room.id });
  return c.body(null, 204);
});

roomRoutes.post("/:code/members/:userId/kick", adminLimit, async (c) => {
  const { code, userId } = validParams(c, memberParamsSchema);
  const { room, target } = await roomService.kickMember(c.var.deps, code, c.var.user.id, userId);
  await c.var.hub.onMemberKicked(toRoomLite(room), target);
  securityEvent("admin_action", { action: "kick", userId: c.var.user.id, roomId: room.id, targetId: target.id });
  return c.body(null, 204);
});

roomRoutes.post("/:code/members/:userId/ban", adminLimit, async (c) => {
  const { code, userId } = validParams(c, memberParamsSchema);
  const { room, target } = await roomService.banMember(c.var.deps, code, c.var.user.id, userId);
  await c.var.hub.onMemberBanned(toRoomLite(room), target);
  securityEvent("admin_action", { action: "ban", userId: c.var.user.id, roomId: room.id, targetId: target.id });
  return c.body(null, 204);
});

roomRoutes.get("/:code/bans", async (c) => {
  const { code } = validParams(c, roomParamsSchema);
  return c.json({ bans: await roomService.listBans(c.var.deps, code, c.var.user.id) });
});

roomRoutes.delete("/:code/bans/:userId", adminLimit, async (c) => {
  const { code, userId } = validParams(c, memberParamsSchema);
  const { room, target } = await roomService.unbanMember(c.var.deps, code, c.var.user.id, userId);
  await c.var.hub.onMemberUnbanned(toRoomLite(room), target);
  securityEvent("admin_action", { action: "unban", userId: c.var.user.id, roomId: room.id, targetId: target.id });
  return c.body(null, 204);
});

// ---- invites (admin) ----

roomRoutes.get("/:code/invites", async (c) => {
  const { code } = validParams(c, roomParamsSchema);
  return c.json({ invites: await inviteService.listInvites(c.var.deps, code, c.var.user.id) });
});

roomRoutes.post("/:code/invites", adminLimit, async (c) => {
  const { code } = validParams(c, roomParamsSchema);
  const body = await validBody(c, inviteCreateSchema);
  const { room, invite, token } = await inviteService.createInvite(c.var.deps, code, c.var.user.id, body);
  await c.var.hub.onInvitesChanged(toRoomLite(room));
  return c.json({ invite, token }, 201);
});

roomRoutes.delete("/:code/invites/:inviteId", adminLimit, async (c) => {
  const { code, inviteId } = validParams(c, inviteParamsSchema);
  const room = await inviteService.revokeInvite(c.var.deps, code, c.var.user.id, inviteId);
  await c.var.hub.onInvitesChanged(toRoomLite(room));
  return c.body(null, 204);
});

