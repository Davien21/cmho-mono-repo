import { Request, Response } from "express";
import { successResponse } from "../../utils/response";
import logger from "../../config/logger";
import webhooksService from "./webhooks.service";

// Bachs retries a delivery that answers 5xx and gives up on a 4xx, so only a delivery that
// fails verification answers 400. A failure while handling a verified event answers 500.
export async function handleBachsWebhook(req: Request, res: Response) {
  const event = webhooksService.verifyBachsEvent(req.body, req.headers);
  const outcome = await webhooksService.processBachsEvent(event);

  logger.info(`Bachs webhook ${event.type} ${event.id}: ${outcome}`);
  res.send(successResponse("Webhook received", { outcome }));
}
