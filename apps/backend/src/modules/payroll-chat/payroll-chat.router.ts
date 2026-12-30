import crypto from "crypto";
import express, { Request, Response } from "express";
import { env } from "../../config/env";
import payrollChatBot from "./payroll-chat.bot";

const router = express.Router();

const isFromTelegram = (req: Request) => {
  const expected = env.TELEGRAM_WEBHOOK_SECRET;
  const given = req.get("x-telegram-bot-api-secret-token");
  if (!expected || !given || expected.length !== given.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));
};

/**
 * @route POST /webhooks/telegram
 * @desc Messages and button taps from the payroll chat
 * @access Public (verified by Telegram's secret header)
 */
router.post("/webhooks/telegram", (req: Request, res: Response) => {
  if (!isFromTelegram(req)) {
    res.sendStatus(401);
    return;
  }

  // Answered before the work starts: Telegram resends an update it thinks was not received.
  res.sendStatus(200);

  try {
    const update = Buffer.isBuffer(req.body)
      ? JSON.parse(req.body.toString("utf8"))
      : req.body;
    payrollChatBot.handleUpdate(update);
  } catch {
    // A body that is not JSON cannot be a Telegram update.
  }
});

export default router;
