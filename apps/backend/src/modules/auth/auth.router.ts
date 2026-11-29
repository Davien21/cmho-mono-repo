import express from "express";
const router = express.Router();

import authController from "./auth.controller";
import { authenticate } from "../../middlewares/authentication";
router.post("/auth/login", authController.login);
router.post("/auth/verify-code", authController.verifyCode);
router.post("/auth/resend-code", authController.resendCode);

router.post("/auth/logout", authController.logout);

router.get("/auth/verify", authenticate, authController.verifyAccess);
router.get("/auth/me", authenticate, authController.getCurrentUser);

export default router;
