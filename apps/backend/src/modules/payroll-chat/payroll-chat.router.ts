import crypto from "crypto";
import express, { Request, Response } from "express";
import { env } from "../../config/env";
import logger from "../../config/logger";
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
router.post("/webhooks/telegram", async (req: Request, res: Response) => {
  if (!isFromTelegram(req)) {
    res.sendStatus(401);
    return;
  }

  let update;
  try {
    update = Buffer.isBuffer(req.body)
      ? JSON.parse(req.body.toString("utf8"))
      : req.body;
  } catch {
    // A body that is not JSON cannot be a Telegram update, and is not worth a resend.
    res.sendStatus(200);
    return;
  }

  // Answered once the message is safely kept and before the work on it starts. If it could
  // not be kept, Telegram is told so and sends it again.
  try {
    await payrollChatBot.receive(update);
    res.sendStatus(200);
  } catch (error) {
    logger.error(`Payroll chat could not keep a message: ${error}`);
    res.sendStatus(500);
  }
});

export default router;
