import bachsClient from "../../lib/bachs";
import { env } from "../../config/env";
import logger from "../../config/logger";
import payrollChatAgent from "./payroll-chat.agent";
import payrollChatBot from "./payroll-chat.bot";
import pinService from "./pin.service";
import telegramClient from "./telegram.client";

const PLAN_WATCH_MS = 4000;
const BALANCE_WATCH_MS = 60 * 1000;
const POLL_RETRY_MS = 5000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Local development has no public address for Telegram to call, so it asks for updates.
const pollForUpdates = async () => {
  await telegramClient.deleteWebhook();
  let offset = 0;

  for (;;) {
    try {
      const updates = await telegramClient.getUpdates(offset);
      for (const update of updates) {
        offset = update.update_id + 1;
        payrollChatBot.handleUpdate(update);
      }
    } catch (error) {
      logger.error(`Payroll chat could not fetch messages: ${(error as Error).message}`);
      await wait(POLL_RETRY_MS);
    }
  }
};

export function startPayrollChat() {
  if (!telegramClient.isConfigured) {
    logger.info("Payroll chat is off (TELEGRAM_BOT_TOKEN is not set)");
    return;
  }
  if (!bachsClient.isConfigured || !payrollChatAgent.isConfigured) {
    logger.info("⚠️  Payroll chat is off (it needs BACHS_API_KEY and ANTHROPIC_API_KEY)");
    return;
  }
  if (!payrollChatBot.hasAllowedUsers) {
    logger.info("⚠️  Payroll chat lets nobody in yet (TELEGRAM_ALLOWED_USER_IDS is empty)");
  }

  if (env.NODE_ENV === "production") {
    if (!env.TELEGRAM_WEBHOOK_SECRET) {
      logger.error("Payroll chat is off (TELEGRAM_WEBHOOK_SECRET is not set)");
      return;
    }
    telegramClient
      .setWebhook(
        `https://api.${env.APP_NAME}.xyz/api/v1/webhooks/telegram`,
        env.TELEGRAM_WEBHOOK_SECRET
      )
      .then(() => logger.info("Payroll chat is on"))
      .catch((error) => logger.error(`Payroll chat webhook: ${error.message}`));
  } else {
    pollForUpdates().catch((error) =>
      logger.error(`Payroll chat stopped: ${(error as Error).message}`)
    );
    logger.info("Payroll chat is on (asking Telegram for messages)");
  }

  telegramClient
    .setCommands([
      { command: "balance", description: "Show the balance" },
      { command: "new", description: "Start a fresh conversation" },
    ])
    .catch((error) => logger.error(`Payroll chat commands: ${error.message}`));

  pinService
    .applyResets(env.TELEGRAM_PIN_RESET)
    .then((cleared) => {
      if (cleared.length > 0) logger.info(`Payroll chat PIN cleared for ${cleared.join(", ")}`);
    })
    .catch((error) => logger.error(`Payroll chat PIN reset: ${error}`));

  setInterval(() => {
    payrollChatBot
      .watchPlans()
      .catch((error) => logger.error(`Payroll chat plan watch: ${error}`));
  }, PLAN_WATCH_MS);
  setInterval(() => {
    payrollChatBot
      .watchBalance()
      .catch((error) => logger.error(`Payroll chat balance watch: ${error}`));
  }, BALANCE_WATCH_MS);
}
