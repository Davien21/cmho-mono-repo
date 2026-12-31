import bachsClient from "../../lib/bachs";
import { env } from "../../config/env";
import logger from "../../config/logger";
import payrollChatAgent from "./payroll-chat.agent";
import payrollChatBot, { CLOSE_WATCH_MS } from "./payroll-chat.bot";
import pinService from "./pin.service";
import telegramClient from "./telegram.client";

const BALANCE_WATCH_MS = 60 * 1000;
const POLL_RETRY_MS = 5000;
// The server this one replaces is given time to finish what it was answering, then what it
// left is picked up. The second pass catches anything it took in while shutting down.
const RESUME_INBOX_AFTER_MS = [20_000, 120_000];
const WEBHOOK_RETRY_MS = [5_000, 15_000, 60_000];
const WEBHOOK_RETRY_MAX_MS = 5 * 60_000;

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
        await payrollChatBot
          .receive(update)
          .catch((error) => logger.error(`Payroll chat could not keep a message: ${error}`));
      }
    } catch (error) {
      logger.error(`Payroll chat could not fetch messages: ${(error as Error).message}`);
      await wait(POLL_RETRY_MS);
    }
  }
};

// Telegram keeps the last address it was given, so a failure here only matters when the
// address or the secret has changed. A refusal will not get better by asking again.
export const registerWebhook = async (url: string, secret: string) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await telegramClient.setWebhook(url, secret);
      logger.info("Payroll chat is on");
      return;
    } catch (error) {
      const { message, status } = error as Error & { status?: number };
      const refused = status !== undefined && status >= 400 && status < 500 && status !== 429;
      if (refused) {
        logger.error(`Payroll chat webhook: ${message}`);
        return;
      }
      const delay = WEBHOOK_RETRY_MS[attempt] ?? WEBHOOK_RETRY_MAX_MS;
      logger.error(`Payroll chat webhook: ${message} (trying again in ${delay / 1000}s)`);
      await wait(delay);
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
    void registerWebhook(
      `https://api.${env.APP_NAME}.xyz/api/v1/webhooks/telegram`,
      env.TELEGRAM_WEBHOOK_SECRET
    );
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

  for (const delay of RESUME_INBOX_AFTER_MS) {
    setTimeout(() => {
      payrollChatBot
        .resumeInbox()
        .catch((error) => logger.error(`Payroll chat inbox: ${error}`));
    }, delay);
  }

  setInterval(() => {
    payrollChatBot
      .watchPlans()
      .catch((error) => logger.error(`Payroll chat plan watch: ${error}`));
  }, CLOSE_WATCH_MS);
  setInterval(() => {
    payrollChatBot
      .watchBalance()
      .catch((error) => logger.error(`Payroll chat balance watch: ${error}`));
  }, BALANCE_WATCH_MS);
}
