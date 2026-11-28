import { Router } from "express";
import * as auth from "../controllers/auth.controller.js";
import { requireAuth } from "../middleware/auth.js";
import { loginIpLimiter, loginLimiter, signupLimiter } from "../middleware/rateLimits.js";
import { loginSchema, signupSchema } from "../validation/schemas.js";
import { validate } from "../validation/validate.js";

export const authRouter = Router();

authRouter.post("/signup", signupLimiter, validate(signupSchema), auth.signup);
authRouter.post("/login", loginIpLimiter, loginLimiter, validate(loginSchema), auth.login);
authRouter.post("/logout", auth.logout);
authRouter.get("/me", requireAuth, auth.me);
