import bachsClient from "../../lib/bachs";
import { env } from "../../config/env";
import logger from "../../config/logger";
import banksService from "../banks/banks.service";
import { Transaction } from "../transactions/transactions.model";
import payrollService from "../transfers/payroll.service";
import { askForBalance, freshBalance } from "./balance";
import { IPayPlan, PayPlan, PayPlanStatus } from "./pay-plan.model";
import payPlanService from "./pay-plan.service";
import payrollChatAgent, { canRead, UserFile } from "./payroll-chat.agent";
import {
  PayrollChat,
  PayrollChatMember,
  PayrollChatState,
} from "./payroll-chat.model";
import { ChatActions } from "./payroll-chat.tools";
import { naira, seconds } from "./format";
import pinService, { PIN_PATTERN, PinStatus } from "./pin.service";
import staffChangeService from "./staff-change.service";
import { renderPlanPdf } from "./plan-pdf";
import {
  addOfferButtons,
  LONG_PLAN,
  planButtons,
  progressOf,
  renderAddOffer,
  renderPlan,
  renderPlanSummary,
  renderProgress,
  renderResult,
  renderSalariesUpdated,
  renderSalaryOffer,
  renderStaffChange,
  renderStaffDone,
  resultButtons,
  salaryOfferButtons,
  SENDING,
  staffChangeButtons,
} from "./plan-card";
import voiceNotes from "./voice";
import telegramClient, {
  InlineKeyboard,
  TelegramMessage,
  TelegramUpdate,
} from "./telegram.client";

// Photos and files can come as an album, one message each, or with a typed line after them,
// so they are given time to arrive. Typed text and voice notes come alone, and wait only long
// enough to catch one message that Telegram split in two.
const GATHER_FILES_MS = 1200;
const GATHER_MS = 500;
export const PLAN_WATCH_MS = 4000;
export const CLOSE_WATCH_MS = 1000;
const CLOSE_WATCH_FOR_MS = 2 * 60 * 1000;
const TYPING_REFRESH_MS = 4000;
const SLOW_NOTICE_MS = 10 * 60 * 1000;
const QUIET_AFTER_RETURN_MS = 2 * 60 * 1000;
// While someone is watching a plan being paid, results are asked for this often instead of
// waiting for the five-minute check or for the provider's own notice.
const RESULT_CHECK_MS = 8000;

const HELD_WHILE_LOCKED = 10;

const nameOf = (message: TelegramMessage) => message.from?.first_name?.trim() || "there";

const pinPrompt = (status: Exclude<PinStatus, "open">, name: string) =>
  ({
    unset: `Hi ${name}, nice to meet you. Before we start, let's secure this chat. Pick a PIN of 4 to 6 digits and send it to me.`,
    confirming: "Thanks. Send it once more so I know I've got it right.",
    locked: `Welcome back, ${name}. Your PIN, please.`,
    blocked: "Too many wrong tries. Please try again in 15 minutes.",
  })[status];

const WHAT_NEXT = "What would you like to do today?";

// A bare hello that was only waiting on the PIN needs no second answer.
const isJustHello = (message: TelegramMessage) =>
  /^(\/start|hi+|hello+|hey+|hiya|yo|good (morning|afternoon|evening))[\s!.,]*$/i.test(
    (message.text ?? "").trim()
  );

const allowedUserIds = () =>
  new Set(
    (env.TELEGRAM_ALLOWED_USER_IDS ?? "")
      .split(",")
      .map((id) => Number(id.trim()))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
  );

// 0701… and +234 701… are the same Nigerian number.
const normalisePhone = (phone: string) => {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("0") ? `234${digits.slice(1)}` : digits;
};

const allowedPhones = () =>
  new Set(
    (env.TELEGRAM_ALLOWED_PHONES ?? "")
      .split(",")
      .map(normalisePhone)
      .filter((phone) => phone.length >= 10)
  );

/** Allowed by Telegram id, or by a shared phone number that is still on the list. */
const isAllowed = async (userId: number) => {
  if (allowedUserIds().has(userId)) return true;
  const member = await PayrollChatMember.findOne({ userId }).select("phone").lean();
  return Boolean(member && allowedPhones().has(member.phone));
};

const messageOf = (error: unknown) =>
  (error as { isOperational?: boolean }).isOperational
    ? (error as Error).message
    : "Sorry, something went wrong on my side and nothing new was sent. Please try again.";

class PayrollChatBot {
  private queues = new Map<number, Promise<void>>();
  private gathering = new Map<
    number,
    { messages: TelegramMessage[]; timer: NodeJS.Timeout; receivedAt: number }
  >();
  private heldWhileLocked = new Map<number, TelegramMessage[]>();
  private lastReturnAt = 0;
  private lastResultCheckAt = 0;
  private lastWatchAt = 0;
  // While a payment started or moved in the last two minutes, its result is looked for every
  // second, so it shows as soon as the bank's notice lands.
  private watchCloselyUntil = 0;
  private isWatching = false;

  get hasAllowedUsers() {
    return allowedUserIds().size > 0 || allowedPhones().size > 0;
  }

  handleUpdate(update: TelegramUpdate) {
    const button = update.callback_query;
    if (button?.message) {
      // Not queued behind a reply that is still being written: a tap is answered at once, and
      // each action lets only one caller through on its own.
      const chatId = button.message.chat.id;
      this.onButton(
        chatId,
        button.from.id,
        button.from.first_name ?? "",
        button.id,
        button.data ?? "",
        button.message
      ).catch(
        (error) => logger.error(`Payroll chat ${chatId}: ${error}`)
      );
      return;
    }

    if (update.message) this.onMessage(update.message);
  }

  // One thing at a time per chat, so two quick messages cannot draft two plans at once.
  private enqueue(chatId: number, work: () => Promise<void>) {
    const next = (this.queues.get(chatId) ?? Promise.resolve())
      .then(work)
      .catch((error) => logger.error(`Payroll chat ${chatId}: ${error}`));
    this.queues.set(chatId, next);
  }

  private onMessage(message: TelegramMessage) {
    const chatId = message.chat.id;
    const userId = message.from?.id;
    if (message.chat.type !== "private" || !userId) return;

    this.admit(message, userId)
      .then(async (isIn) => {
        if (!isIn || message.contact) return;
        if (await this.passPin(message, userId)) this.gather(chatId, userId, message);
      })
      .catch((error) => logger.error(`Payroll chat ${chatId}: ${error}`));
  }

  // People get in by sharing their own phone number, which Telegram vouches for. A typed
  // number proves nothing, so only the share button counts.
  private async admit(message: TelegramMessage, userId: number) {
    const chatId = message.chat.id;
    if (await isAllowed(userId)) return true;

    const contact = message.contact;
    if (contact && contact.user_id === userId) {
      const phone = normalisePhone(contact.phone_number);
      if (allowedPhones().has(phone)) {
        await PayrollChatMember.updateOne(
          { userId },
          { $set: { phone, name: message.from?.first_name } },
          { upsert: true }
        );
        logger.info(`Payroll chat let in Telegram user ${userId} by phone`);
        const pinStatus = await pinService.status(userId);
        await telegramClient.sendMessage(
          chatId,
          pinStatus === "open"
            ? `Welcome back, ${nameOf(message)}. ${WHAT_NEXT}`
            : pinPrompt(pinStatus, nameOf(message)),
          { removeKeyboard: true }
        );
        return false;
      }
    }

    logger.info(`Payroll chat turned away Telegram user ${userId}`);
    const typedANumber = /^\+?[\d\s-]{10,}$/.test((message.text ?? "").trim());
    const words = contact
      ? contact.user_id === userId
        ? "Sorry, you don't have access to this bot."
        : "Please share your own number with the button below."
      : typedANumber
        ? "Please tap the Share my number button below."
        : "Welcome. Please share your number.";
    await telegramClient
      .sendMessage(
        chatId,
        words,
        contact?.user_id === userId
          ? { removeKeyboard: true }
          : { askForPhone: "Share my number" }
      )
      .catch(() => undefined);
    return false;
  }

  /**
   * The chat locks after ten quiet minutes. What arrives while it is locked is held and
   * handled once the PIN is in, so nobody has to send a list twice. A message that is a PIN
   * is deleted from the chat and never reaches the model.
   */
  private async passPin(message: TelegramMessage, userId: number) {
    const chatId = message.chat.id;
    const status = await pinService.status(userId);
    if (status === "open") {
      await pinService.touch(userId);
      return true;
    }

    const text = (message.text ?? "").trim();
    const pin = PIN_PATTERN.test(text) ? text : null;
    if (pin) await telegramClient.deleteMessage(chatId, message.message_id);
    const name = nameOf(message);
    const say = (words: string) => telegramClient.sendMessage(chatId, words);

    if (status === "blocked") {
      await say(pinPrompt("blocked", name));
      return false;
    }

    if (!pin) {
      const held = this.heldWhileLocked.get(chatId) ?? [];
      this.heldWhileLocked.set(chatId, [...held, message].slice(-HELD_WHILE_LOCKED));
      await say(pinPrompt(status, name));
      return false;
    }

    if (status === "unset") {
      const refusal = await pinService.propose(userId, pin);
      await say(refusal ?? pinPrompt("confirming", name));
      return false;
    }

    if (status === "confirming") {
      if (await pinService.confirm(userId, pin)) {
        await say("Thanks.");
        this.releaseHeld(chatId, userId);
      } else {
        await say(
          "Those two didn't match. Let's try again: pick a PIN of 4 to 6 digits and send it to me."
        );
      }
      return false;
    }

    const { ok, triesLeft } = await pinService.verify(userId, pin);
    if (!ok) {
      await say(
        triesLeft > 0
          ? `That's not it. You have ${triesLeft} more ${triesLeft === 1 ? "try" : "tries"}.`
          : pinPrompt("blocked", name)
      );
      return false;
    }
    if (!this.releaseHeld(chatId, userId)) await say(`Thanks. ${WHAT_NEXT}`);
    return false;
  }

  /** Hands on what was waiting for the PIN. True when something real was waiting. */
  private releaseHeld(chatId: number, userId: number) {
    const held = (this.heldWhileLocked.get(chatId) ?? []).filter(
      (message) => !isJustHello(message)
    );
    this.heldWhileLocked.delete(chatId);
    held.forEach((message) => this.gather(chatId, userId, message));
    return held.length > 0;
  }

  private gather(chatId: number, userId: number, message: TelegramMessage) {
    const pending = this.gathering.get(chatId);
    if (pending) {
      clearTimeout(pending.timer);
    } else {
      // The wait is put to use: the person sees the bot is on it, and what nearly every reply
      // needs from the provider is asked for now instead of at the end.
      void telegramClient.showTyping(chatId);
      void askForBalance();
      void banksService.getNigerianBanks().catch(() => undefined);
    }
    const receivedAt = pending?.receivedAt ?? Date.now();
    const messages = [...(pending?.messages ?? []), message];
    const hasFiles = messages.some((sent) => sent.photo || sent.document);
    const timer = setTimeout(
      () => {
        this.gathering.delete(chatId);
        this.enqueue(chatId, () => this.onRequest(chatId, userId, messages, receivedAt));
      },
      hasFiles ? GATHER_FILES_MS : GATHER_MS
    );
    this.gathering.set(chatId, { messages, timer, receivedAt });
  }

  private async onRequest(
    chatId: number,
    userId: number,
    messages: TelegramMessage[],
    receivedAt = Date.now()
  ) {
    const typed = messages
      .map((message) => message.text ?? message.caption ?? "")
      .filter(Boolean)
      .join("\n");

    if (/^\/(start|new)\b/.test(typed)) {
      await payrollChatAgent.forget(chatId);
      await PayrollChat.updateOne(
        { chatId },
        { $set: { userId, name: messages[0].from?.first_name } },
        { upsert: true }
      );
      await telegramClient.sendMessage(chatId, `Hi ${nameOf(messages[0])}. ${WHAT_NEXT}`);
      return;
    }

    // Answered without the model, so it is instant.
    if (/^\/balance\b/.test(typed)) {
      const { availableKobo, pendingKobo } = await freshBalance();
      await telegramClient.sendMessage(
        chatId,
        `Your balance is ${naira(availableKobo)}.${pendingKobo > 0 ? ` Another ${naira(pendingKobo)} is on its way in.` : ""}`
      );
      return;
    }

    const typing = setInterval(
      () => void telegramClient.showTyping(chatId),
      TYPING_REFRESH_MS
    );
    void telegramClient.showTyping(chatId);

    const startedAt = Date.now();
    try {
      const spoken = await this.hear(chatId, messages);
      const heardAt = Date.now();
      const text = [typed, spoken].filter(Boolean).join("\n");
      const files = await this.readFiles(messages);
      const readAt = Date.now();
      const answer = await payrollChatAgent.reply(
        { chatId, userId },
        { text, files, userName: messages[0].from?.first_name },
        this.actionsFor(chatId)
      );
      if (answer) await telegramClient.sendMessage(chatId, answer);
      logger.info(
        `Payroll chat reply: ${seconds(Date.now() - receivedAt)} from the message (waited ${seconds(startedAt - receivedAt)}, voice ${seconds(heardAt - startedAt)}, files ${seconds(readAt - heardAt)}, answer ${seconds(Date.now() - readAt)})`
      );
    } catch (error) {
      logger.error(`Payroll chat request failed: ${error}`);
      const isFileProblem = error instanceof UnreadableFile;
      await telegramClient.sendMessage(
        chatId,
        isFileProblem
          ? error.message
          : "Sorry, I couldn't do that just now. Nothing was sent. Please try again."
      );
    } finally {
      clearInterval(typing);
    }
  }

  // What was heard is shown back first, so a misheard name or amount is seen before any plan.
  private async hear(chatId: number, messages: TelegramMessage[]) {
    const heard: string[] = [];
    let names: string | null = null;
    for (const message of messages) {
      const clip = message.voice ?? message.audio;
      if (!clip) continue;
      if (!voiceNotes.isConfigured) {
        throw new UnreadableFile("Voice notes are not set up yet. Please type it instead.");
      }
      names ??= await voiceNotes.staffNames().catch(() => "");

      let words: string;
      try {
        words = await voiceNotes.transcribe(
          await this.fetch(clip),
          clip.mime_type ?? "audio/ogg",
          names
        );
      } catch (error) {
        if (error instanceof UnreadableFile) throw error;
        throw new UnreadableFile("I could not make out that voice note. Please try again or type it.");
      }
      await telegramClient.sendMessage(chatId, `🎤 ${words}`);
      heard.push(words);
    }

    // The names go to the model too, so it can match a misheard one without looking it up.
    return heard.length > 0
      ? `[Spoken, then written down by a machine. Names may be misspelled: match them to the staff list by sound, and ask if you are not sure who was meant.${names ? ` On the staff list: ${names}.` : ""}]\n${heard.join("\n")}`
      : "";
  }

  private async readFiles(messages: TelegramMessage[]): Promise<UserFile[]> {
    const files: UserFile[] = [];

    for (const message of messages) {
      const photo = message.photo?.at(-1);
      if (photo) {
        files.push({ mimeType: "image/jpeg", data: await this.fetch(photo) });
      }

      const document = message.document;
      if (!document) continue;
      const mimeType = document.mime_type ?? "";
      if (!canRead(mimeType)) {
        throw new UnreadableFile(
          "I can read photos, screenshots, PDFs and plain text. For a Word or Excel file, send a screenshot of it or save it as a PDF."
        );
      }
      files.push({
        mimeType,
        data: await this.fetch(document),
        name: document.file_name,
      });
    }

    return files;
  }

  private async fetch(file: Parameters<typeof telegramClient.download>[0]) {
    try {
      return await telegramClient.download(file);
    } catch (error) {
      throw new UnreadableFile((error as Error).message);
    }
  }

  private actionsFor(chatId: number): ChatActions {
    return {
      showPlan: async (plan, options = {}) => {
        const totals = await payPlanService.totals(plan);
        const isDraft = plan.status === PayPlanStatus.DRAFT;
        const oldCards = [...(options.replacedCards ?? [])];
        if (isDraft && plan.cardMessageId) oldCards.push(plan.cardMessageId);
        for (const messageId of oldCards) {
          await telegramClient.removeButtons(chatId, messageId).catch(() => undefined);
        }

        const payCount = plan.lines.filter((line) => !line.blockedReason).length;
        // Nobody can be paid yet: the model asks for what is missing, and a card adds nothing.
        if (payCount === 0) return totals;
        if (payCount > LONG_PLAN) {
          const sent = await telegramClient.sendDocument(
            chatId,
            {
              name: "pay-plan.pdf",
              data: await renderPlanPdf(plan, totals),
              mimeType: "application/pdf",
            },
            renderPlanSummary(plan, totals),
            { html: true, buttons: isDraft ? planButtons(plan, totals) : undefined }
          );
          if (isDraft) await payPlanService.setCardMessage(plan._id, sent.message_id);
          return totals;
        }

        const texts = renderPlan(plan, totals, options);
        for (const [index, text] of texts.entries()) {
          const isLast = index === texts.length - 1;
          const sent = await telegramClient.sendMessage(chatId, text, {
            html: true,
            buttons: isLast && isDraft ? planButtons(plan, totals) : undefined,
          });
          if (isLast && isDraft) {
            await payPlanService.setCardMessage(plan._id, sent.message_id);
          }
        }

        return totals;
      },
      showStaffChange: async (change, replacedCards) => {
        for (const messageId of replacedCards) {
          await telegramClient.removeButtons(chatId, messageId).catch(() => undefined);
        }
        const texts = renderStaffChange(change);
        for (const [index, text] of texts.entries()) {
          const isLast = index === texts.length - 1;
          const sent = await telegramClient.sendMessage(chatId, text, {
            html: true,
            buttons: isLast ? staffChangeButtons(change) : undefined,
          });
          if (isLast) await staffChangeService.setCardMessage(change._id, sent.message_id);
        }
      },
    };
  }

  private async onButton(
    chatId: number,
    userId: number,
    firstName: string,
    callbackId: string,
    data: string,
    message: TelegramMessage
  ) {
    if (!(await isAllowed(userId))) {
      await telegramClient.answerCallback(callbackId, "This chat is private.");
      return;
    }

    const pinStatus = await pinService.status(userId);
    if (pinStatus !== "open") {
      await telegramClient.answerCallback(callbackId, "Please enter your PIN first.");
      await telegramClient.sendMessage(
        chatId,
        pinStatus === "locked"
          ? "Please enter your PIN so we can continue."
          : pinPrompt(pinStatus, firstName.trim() || "there")
      );
      return;
    }
    await pinService.touch(userId);

    const [action, id] = data.split(":");
    await telegramClient.answerCallback(callbackId);

    try {
      if (action === "pay") await this.pay(chatId, id, message.message_id);
      else if (action === "cancel") await this.cancel(chatId, id, message.message_id);
      else if (action === "retry") await this.retry(chatId, id, message.message_id);
      else if (action === "return") await this.returnMoney(chatId, id, message.message_id);
      else if (action === "staff") await this.applyStaffChange(chatId, id, message.message_id);
      else if (action === "addstaff") {
        const names = await payPlanService.addNewPeopleToStaff(id, chatId);
        await telegramClient.removeButtons(chatId, message.message_id);
        await this.tell(
          chatId,
          names.length === 1
            ? `Done. ${names[0]} has been added.`
            : names.length > 1
              ? `Done. ${names.length} people have been added.`
              : "They are already on your staff list."
        );
      } else if (action === "setsalary") {
        const lines = await payPlanService.updateSalariesFromPlan(id, chatId);
        await telegramClient.removeButtons(chatId, message.message_id);
        await this.tell(chatId, renderSalariesUpdated(lines));
      } else if (action === "nosalary" || action === "nostaff") {
        await telegramClient.removeButtons(chatId, message.message_id);
        await this.tell(chatId, "Okay.");
      } else if (action === "staffcancel") {
        const wasWaiting = await staffChangeService.cancel(id, chatId);
        await telegramClient.removeButtons(chatId, message.message_id);
        await telegramClient.sendMessage(
          chatId,
          wasWaiting ? "Okay, cancelled." : "That one was no longer waiting."
        );
      }
    } catch (error) {
      if (!(error as { isOperational?: boolean }).isOperational) {
        logger.error(`Payroll chat button ${action} failed: ${error}`);
      }
      await telegramClient.sendMessage(chatId, messageOf(error));
    }
  }

  private async pay(chatId: number, planId: string, cardMessageId: number) {
    const removeButtons = () =>
      telegramClient.removeButtons(chatId, cardMessageId).catch(() => undefined);
    const tappedAt = Date.now();
    // Sent before any checking, so the tap is seen to have landed.
    const status = await telegramClient.sendMessage(chatId, SENDING);

    let plan: IPayPlan;
    try {
      plan = await payPlanService.start(planId, chatId);
    } catch (error) {
      const waiting = await payPlanService.latestDraft(chatId);
      if (String(waiting?._id) !== planId) await removeButtons();
      if (!(error as { isOperational?: boolean }).isOperational) {
        logger.error(`Payroll chat could not start plan ${planId}: ${error}`);
      }
      await telegramClient.editMessage(chatId, status.message_id, messageOf(error));
      return;
    }
    this.watchCloselyUntil = Date.now() + CLOSE_WATCH_FOR_MS;
    logger.info(`Pay plan ${planId}: started ${seconds(Date.now() - tappedAt)} after the tap`);
    await removeButtons();

    await payPlanService.update(plan._id, {
      progressMessageId: status.message_id,
      lastProgress: SENDING,
    });
  }

  private async cancel(chatId: number, planId: string, cardMessageId: number) {
    const wasCancelled = await payPlanService.cancel(planId, chatId);
    await telegramClient.removeButtons(chatId, cardMessageId);
    await telegramClient.sendMessage(
      chatId,
      wasCancelled ? "Okay, cancelled." : "That one was no longer waiting."
    );
  }

  private async applyStaffChange(chatId: number, changeId: string, cardMessageId: number) {
    try {
      const change = await staffChangeService.apply(changeId, chatId);
      await telegramClient.sendMessage(chatId, renderStaffDone(change));
    } finally {
      await telegramClient.removeButtons(chatId, cardMessageId).catch(() => undefined);
    }
  }

  private async planOf(transactionId: string, chatId: number) {
    const transaction = await Transaction.findById(transactionId)
      .select("transfer")
      .lean();
    return transaction
      ? PayPlan.findOne({ transfer: transaction.transfer, chatId }).lean<IPayPlan>()
      : null;
  }

  private async retry(chatId: number, transactionId: string, messageId: number) {
    const plan = await this.planOf(transactionId, chatId);
    if (!plan) return;

    await payrollService.retryPayout(transactionId);
    this.watchCloselyUntil = Date.now() + CLOSE_WATCH_FOR_MS;
    await telegramClient.removeButtons(chatId, messageId);
    const sent = await telegramClient.sendMessage(chatId, "Trying again…");
    await payPlanService.update(plan._id, {
      status: PayPlanStatus.PAYING,
      progressMessageId: sent.message_id,
      lastProgress: null,
      slowNoticeSent: false,
    });
  }

  private async returnMoney(chatId: number, transactionId: string, messageId: number) {
    const plan = await this.planOf(transactionId, chatId);
    if (!plan) return;

    this.lastReturnAt = Date.now();
    const returned = await payrollService.returnFunds(transactionId);
    const progress = await this.progress(plan);
    await telegramClient.editMessage(chatId, messageId, renderResult(progress), {
      html: true,
      buttons: resultButtons(progress),
    });
    await telegramClient.sendMessage(
      chatId,
      returned
        ? `${naira(returned.amountInKobo)} is back in your balance.`
        : "The money is back in your balance."
    );
  }

  private async progress(plan: IPayPlan) {
    const transactions = await Transaction.find({ transfer: plan.transfer })
      .sort({ _id: 1 })
      .populate("employee")
      .lean();
    return progressOf(transactions as any);
  }

  /** Reports on plans that are being paid. Reads the database, so a restart loses nothing. */
  async watchPlans() {
    if (this.isWatching) return;
    const isDue = Date.now() - this.lastWatchAt >= PLAN_WATCH_MS - CLOSE_WATCH_MS / 2;
    if (!isDue && Date.now() > this.watchCloselyUntil) return;
    this.isWatching = true;
    this.lastWatchAt = Date.now();

    try {
      for (const plan of await payPlanService.recoverStalledStarts()) {
        await telegramClient.sendMessage(
          plan.chatId,
          "The last plan did not start, so nothing was sent. Ask for it again when you are ready."
        );
      }

      const paying = await payPlanService.payingPlans();
      if (paying.length > 0 && Date.now() - this.lastResultCheckAt > RESULT_CHECK_MS) {
        this.lastResultCheckAt = Date.now();
        await payrollService
          .reconcile({ minAgeMs: RESULT_CHECK_MS })
          .catch((error) => logger.error(`Payroll chat result check: ${error}`));
      }

      for (const plan of paying) {
        await this.reportOn(plan).catch((error) =>
          logger.error(`Could not report on pay plan ${plan._id}: ${error}`)
        );
      }
    } finally {
      this.isWatching = false;
    }
  }

  private async reportOn(plan: IPayPlan) {
    const progress = await this.progress(plan);
    if (progress.total === 0) return;

    if (progress.pending > 0) {
      const text = renderProgress(progress);
      if (text !== plan.lastProgress && plan.progressMessageId) {
        this.watchCloselyUntil = Date.now() + CLOSE_WATCH_FOR_MS;
        await telegramClient.editMessage(plan.chatId, plan.progressMessageId, text);
        await payPlanService.update(plan._id, { lastProgress: text });
      }

      const isSlow = Date.now() - plan.updatedAt.getTime() > SLOW_NOTICE_MS;
      if (isSlow && !plan.slowNoticeSent) {
        await payPlanService.update(plan._id, { slowNoticeSent: true });
        await telegramClient.sendMessage(
          plan.chatId,
          `${progress.pending} of ${progress.total} are still on their way. I'll tell you when they land.`
        );
      }
      return;
    }

    await payPlanService.update(plan._id, { status: PayPlanStatus.DONE });
    if (plan.progressMessageId) {
      await telegramClient.deleteMessage(plan.chatId, plan.progressMessageId);
    }
    await this.tell(plan.chatId, renderResult(progress), resultButtons(progress));
    await this.logPaymentTimes(plan).catch(() => undefined);

    const paidIds = progress.paid.map((tx) => String(tx.employee._id));
    const newPeople = await payPlanService.newPeopleToOffer(plan, paidIds);
    if (newPeople.length > 0) {
      await this.tell(
        plan.chatId,
        renderAddOffer(newPeople.map((person) => person.name)),
        addOfferButtons(plan._id)
      );
    }

    const differences = await payPlanService.salaryDifferencesToRaise(plan, paidIds);
    if (differences.length > 0) {
      await this.tell(
        plan.chatId,
        renderSalaryOffer(differences),
        salaryOfferButtons(plan._id, differences.length)
      );
    }
  }

  /** Says something the model should know was said when the user answers it in words. */
  private async tell(chatId: number, words: string, buttons?: InlineKeyboard) {
    await telegramClient.sendMessage(chatId, words, { html: true, buttons });
    await payrollChatAgent
      .remember(chatId, words)
      .catch((error) => logger.error(`Payroll chat could not note a message: ${error}`));
  }

  // Where a payment's time went, from the times each salary already records.
  private async logPaymentTimes(plan: IPayPlan) {
    const salaries = await Transaction.find({ transfer: plan.transfer })
      .select("createdAt updatedAt providerMeta.payoutAttemptedAt providerMeta.completedAt")
      .lean<
        {
          createdAt: Date;
          updatedAt: Date;
          providerMeta?: { payoutAttemptedAt?: Date; completedAt?: Date };
        }[]
      >();
    if (salaries.length === 0) return;

    const startedAt = Math.min(...salaries.map((salary) => salary.createdAt.getTime()));
    const latest = (pick: (salary: (typeof salaries)[number]) => Date | undefined) =>
      Math.max(...salaries.map((salary) => pick(salary)?.getTime() ?? startedAt));
    const handedOverAt = latest((salary) => salary.providerMeta?.payoutAttemptedAt);
    const settledAt = latest((salary) => salary.providerMeta?.completedAt ?? salary.updatedAt);
    logger.info(
      `Pay plan ${plan._id}: ${salaries.length} salaries, last one handed to the provider ${seconds(handedOverAt - startedAt)} after the start, last result ${seconds(settledAt - startedAt)}, shown in the chat ${seconds(Date.now() - startedAt)}`
    );
  }

  /** Tells everyone in the chat when money arrives in the balance. */
  async watchBalance() {
    const key = `balance:${bachsClient.mode}`;
    const { availableKobo } = await payrollService.getPayrollBalance();
    const previous = await PayrollChatState.findOneAndUpdate(
      { key },
      { $set: { value: availableKobo } },
      { upsert: true }
    ).lean();

    const before = typeof previous?.value === "number" ? previous.value : null;
    if (before === null || availableKobo <= before) return;

    // A returned salary or a payment still settling also moves the balance up.
    const isOwnDoing =
      Date.now() - this.lastReturnAt < QUIET_AFTER_RETURN_MS ||
      (await payPlanService.payingPlans()).length > 0;
    if (isOwnDoing) return;

    const chats = await PayrollChat.find().select("chatId userId").lean();
    for (const chat of chats) {
      if (!(await isAllowed(chat.userId))) continue;
      await telegramClient
        .sendMessage(
          chat.chatId,
          `${naira(availableKobo - before)} just came in. Your balance is now ${naira(availableKobo)}.`
        )
        .catch(() => undefined);
    }
  }
}

class UnreadableFile extends Error {}

const payrollChatBot = new PayrollChatBot();

export default payrollChatBot;
