import { Router } from "express";
import * as invites from "../controllers/invite.controller.js";
import * as rooms from "../controllers/room.controller.js";
import { requireAuth } from "../middleware/auth.js";
import { adminActionLimiter, createRoomLimiter, joinIpLimiter, joinUserLimiter } from "../middleware/rateLimits.js";
import {
  createRoomSchema,
  inviteCreateSchema,
  inviteParamsSchema,
  joinRoomSchema,
  memberParamsSchema,
  roomParamsSchema,
  roomSettingsSchema,
} from "../validation/schemas.js";
import { validate } from "../validation/validate.js";

export const roomRouter = Router();
roomRouter.use(requireAuth);

const room = validate(roomParamsSchema, "params");
const member = validate(memberParamsSchema, "params");

roomRouter.get("/", rooms.listMyRooms);
roomRouter.post("/", createRoomLimiter, validate(createRoomSchema), rooms.createRoom);
roomRouter.post("/join", joinIpLimiter, joinUserLimiter, validate(joinRoomSchema), rooms.joinRoom);

roomRouter.get("/:code", room, rooms.getRoom);
roomRouter.patch("/:code", adminActionLimiter, room, validate(roomSettingsSchema), rooms.updateSettings);
roomRouter.post("/:code/leave", room, rooms.leaveRoom);
roomRouter.delete("/:code", adminActionLimiter, room, rooms.deleteRoom);

roomRouter.post("/:code/members/:userId/kick", adminActionLimiter, member, rooms.kickMember);
roomRouter.post("/:code/members/:userId/ban", adminActionLimiter, member, rooms.banMember);
roomRouter.get("/:code/bans", room, rooms.listBans);
roomRouter.delete("/:code/bans/:userId", adminActionLimiter, member, rooms.unbanMember);

roomRouter.get("/:code/invites", room, invites.list);
roomRouter.post("/:code/invites", adminActionLimiter, room, validate(inviteCreateSchema), invites.create);
roomRouter.delete("/:code/invites/:inviteId", adminActionLimiter, validate(inviteParamsSchema, "params"), invites.revoke);
