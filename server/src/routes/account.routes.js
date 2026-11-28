import express, { Router } from "express";
import { LIMITS } from "../config/constants.js";
import * as invites from "../controllers/invite.controller.js";
import * as profile from "../controllers/profile.controller.js";
import * as sessions from "../controllers/session.controller.js";
import { requireAuth } from "../middleware/auth.js";
import { inviteLimiter, profileLimiter, sessionLimiter } from "../middleware/rateLimits.js";
import { z } from "zod";
import { inviteTokenSchema, profileUpdateSchema, sessionParamsSchema, userParamsSchema } from "../validation/schemas.js";
import { validate } from "../validation/validate.js";

/** /api/sessions — device management */
export const sessionRouter = Router();
sessionRouter.use(requireAuth, sessionLimiter);
sessionRouter.get("/", sessions.list);
sessionRouter.post("/revoke-others", sessions.revokeOthers);
sessionRouter.delete("/:id", validate(sessionParamsSchema, "params"), sessions.revoke);

/** /api/profile — the signed-in user's own profile */
export const profileRouter = Router();
profileRouter.use(requireAuth);
profileRouter.patch("/", profileLimiter, validate(profileUpdateSchema), profile.update);
profileRouter.put(
  "/avatar",
  profileLimiter,
  express.raw({ type: ["image/png", "image/jpeg", "image/webp"], limit: LIMITS.AVATAR_MAX_BYTES }),
  profile.uploadAvatar,
);
profileRouter.delete("/avatar", profileLimiter, profile.removeAvatar);

/** /api/users — other users, visible only to people who share a room with them */
export const userRouter = Router();
userRouter.use(requireAuth);
userRouter.get("/:userId", validate(userParamsSchema, "params"), profile.getUser);
userRouter.get("/:userId/avatar", validate(userParamsSchema, "params"), profile.getAvatar);

/** /api/invites — token-based preview and redemption (token in the JSON body only) */
export const inviteRouter = Router();
const tokenBody = validate(z.object({ token: inviteTokenSchema }));
inviteRouter.use(requireAuth);
inviteRouter.post("/preview", inviteLimiter, tokenBody, invites.preview);
inviteRouter.post("/accept", inviteLimiter, tokenBody, invites.accept);
