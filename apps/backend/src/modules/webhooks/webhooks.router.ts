import express from "express";
import { handleBachsWebhook } from "./webhooks.controller";

const router = express.Router();

/**
 * @route POST /webhooks/bachs
 * @desc Handle Bachs webhook events
 * @access Public (verified by signature)
 */
router.post("/webhooks/bachs", handleBachsWebhook);

export default router;
