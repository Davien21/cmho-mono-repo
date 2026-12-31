import crypto from "crypto";
import bachsClient from "../../lib/bachs";
import { env } from "../../config/env";
import logger from "../../config/logger";
import banksService from "../banks/banks.service";
import { Transaction } from "../transactions/transactions.model";
import { FundsLocation, TransactionStatus } from "../transactions/transactions.types";
import payrollService from "../transfers/payroll.service";
import { askForBalance, freshBalance } from "./balance";
import { IPayPlan, payableLines, PayPlan, PayPlanStatus } from "./pay-plan.model";
import payPlanService from "./pay-plan.service";
import payrollChatAgent, { canRead, UserFile } from "./payroll-chat.agent";
import {
  PayrollChat,
  PayrollChatInbox,
  PayrollChatMember,
  PayrollChatState,
} from "./payroll-chat.model";
import { ChatActions } from "./payroll-chat.tools";
import { escapeHtml, naira, people, seconds } from "./format";
import { STILL_WAITING } from "./notes";
import pinService, { PIN_PATTERN, PinStatus } from "./pin.service";
import staffChangeService from "./staff-change.service";
import { readyItems } from "./staff-change.model";
import { renderPlanPdf } from "./plan-pdf";
import {
  addOfferButtons,
  renderAdded,
  LONG_PLAN,
  planButtons,
  progressOf,
  renderAddOffer,
  renderCautions,
  renderPlan,
  renderPlanSummary,
  renderProgress,
  renderResult,
  renderSalariesUpdated,
  moveButtons,
  renderMoved,
  renderMoveQuestion,
  renderAlreadyGone,
  renderLeftOut,
  renderReminder,
  renderStoppedLater,
  renderScheduled,
  renderScheduledItem,
  renderSkipped,
  renderUnscheduled,
  scheduledButtons,
  whenText,
  renderSalaryOffer,
  renderStaffChange,
  renderStaffDone,
  resultButtons,
  salaryOfferButtons,
  SENDING,
  shortfallLine,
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
const STILL_ARRIVING_MS = 50;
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
// A message kept from before a restart is answered if it is this fresh. Past that the person
// has moved on, and is told to send it again instead.
const ANSWER_AFTER_RESTART_WITHIN_MS = 15 * 60 * 1000;
const THIS_SERVER = crypto.randomUUID();
const MONGO_DUPLICATE_KEY = 11000;
const STRANGER_REPLY_GAP_MS = 60 * 1000;
const TAP_REMEMBERED_MS = 10 * 60 * 1000;
// Telegram refuses a message of more than 4096 characters.
const REPLY_LIMIT = 3900;

const nameOf = (message: TelegramMessage) => message.from?.first_name?.trim() || "there";

const pinPrompt = (status: Exclude<PinStatus, "open">, name: string) =>
  ({
    unset: `Hi ${name}, nice to meet you. Before we start, let's secure this chat. Pick a PIN of 4 to 6 digits and send it to me.`,
    confirming: "Thanks. Send it once more so I know I've got it right.",
    locked: `Welcome back, ${name}. Your PIN, please.`,
    blocked: "Too many wrong tries. Please try again later.",
  })[status];

const howLong = (ms: number) => {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.ceil(minutes / 60);
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
};

const blockedWords = (ms: number) =>
  `Too many wrong tries. Please try again in ${howLong(ms)}.`;

const splitReply = (text: string) => {
  const parts: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    if (current && current.length + line.length + 1 > REPLY_LIMIT) {
      parts.push(current);
      current = "";
    }
    current = current ? `${current}\n${line}` : line;
    while (current.length > REPLY_LIMIT) {
      parts.push(current.slice(0, REPLY_LIMIT));
      current = current.slice(REPLY_LIMIT);
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
};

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

// A PIN cannot be reset from the chat, so someone who says they forgot it is told where to go
// instead of being asked for it again.
const FORGOT_PIN =
  /\b(forg[oe]t|forgotten|lost|reset|can'?t remember|don'?t (know|remember))\b[^.?!]*\bpin\b|\bpin\b[^.?!]*\b(forg[oe]t|forgotten|lost|reset)\b/i;
const FORGOT_PIN_REPLY =
  "No problem. I can't reset it from this chat. Please ask whoever set up this bot for you to reset it, then you can pick a new one.";

const SECOND_TAP_MS = 15_000;
const TRY_AGAIN_AFTER_MS = 30_000;

const NOT_SENT_PAYABLE_FOR_MS = 60 * 60 * 1000;

// 403: the bot was blocked. 400: Telegram will never take this message. Trying again is no use.
const willNeverDeliver = (error: unknown) =>
  [400, 403].includes((error as { status?: number }).status ?? 0);

const LOST_ACCESS = "the person who scheduled it no longer has access";
// No Telegram user has this id, so a notice to the owners leaves none of them out.
const NOBODY = 0;

const sumAndPeople = (plan: IPayPlan) => {
  const lines = payableLines(plan);
  return `${naira(lines.reduce((sum, line) => sum + line.amountKobo, 0))} to ${people(lines.length)}`;
};

const lostAccessWords = (plan: IPayPlan) =>
  `A payment of ${sumAndPeople(plan)} scheduled for ${whenText(plan.sendAt ?? new Date())} was not sent: ${LOST_ACCESS} to this payroll chat. It has been cancelled${plan.repeat ? " and will not repeat" : ""}.`;

// What the pay code says when a tap cannot go ahead, put in the chat's own words. The payment
// company is never named to the user.
const inChatWords = (message: string) => {
  if (/already being retried or returned/i.test(message)) return "I'm already on it.";
  if (/no failed salary waiting/i.test(message)) return "That one has already been sorted.";
  const unfinished = message.match(/payment that is not finished: (.+?)\. Wait/);
  if (unfinished) {
    return `${unfinished[1]} has an earlier payment that isn't finished, so nothing was sent.`;
  }
  return message.replace(/\bBachs\b/g, "the payment service");
};

const messageOf = (error: unknown) =>
  (error as { isOperational?: boolean }).isOperational
    ? inChatWords((error as Error).message)
    : "Sorry, something went wrong on my side and nothing new was sent. Please try again.";

const cannotOpen = (mimeType: string) => {
  const kind = /sheet|excel/.test(mimeType)
    ? "Excel files"
    : /word/.test(mimeType)
      ? "Word files"
      : "that kind of file";
  return `Sorry, I can't open ${kind}. A photo, a screenshot or a PDF of it works.`;
};

class PayrollChatBot {
  private queues = new Map<number, Promise<void>>();
  private gates = new Map<number, Promise<void>>();
  private arrivals = new Map<number, Promise<boolean>>();
  private turnedAwayAt = new Map<number, number>();
  private tappedWhileLockedAt = new Map<number, number>();
  private gathering = new Map<
    number,
    { messages: TelegramMessage[]; timer: NodeJS.Timeout; receivedAt: number }
  >();
  private heldWhileLocked = new Map<number, TelegramMessage[]>();
  // The salary question still showing its buttons in each chat, so they can be taken away
  // when it is answered in words instead.
  private salaryOffers = new Map<number, { messageId: number; employeeIds: string[] }>();
  private arrivedAt = new WeakMap<TelegramMessage, number>();
  private lastResultCheckAt = 0;
  private lastWatchAt = 0;
  // While a payment started or moved in the last two minutes, its result is looked for every
  // second, so it shows as soon as the bank's notice lands.
  private watchCloselyUntil = 0;
  private isWatching = false;
  // A message that did not get through is tried again, but not on every four-second pass.
  private tryAgainAt = new Map<string, number>();
  private saidNotSent = new Set<string>();

  get hasAllowedUsers() {
    return allowedUserIds().size > 0 || allowedPhones().size > 0;
  }

  /**
   * Takes an update from Telegram. Resolves once a message is safely kept, before any work on
   * it starts, so Telegram is told "received" only for what a restart can no longer lose.
   */
  async receive(update: TelegramUpdate) {
    const message = update.message;
    if (message) this.arrivedAt.set(message, Date.now());
    if (message?.chat.type === "private" && message.from?.id) {
      const chatId = message.chat.id;
      // What looks like a PIN is never written down anywhere.
      const isKept =
        !message.contact && !PIN_PATTERN.test((message.text ?? "").trim());
      // In turn for each chat, so two messages sent together are worked on in the order sent.
      const arrival = (this.arrivals.get(chatId) ?? Promise.resolve(true))
        .catch(() => true)
        .then(() => (isKept ? this.keep(message) : true));
      this.arrivals.set(chatId, arrival);
      void arrival
        .catch(() => undefined)
        .finally(() => {
          if (this.arrivals.get(chatId) === arrival) this.arrivals.delete(chatId);
        });
      // False when Telegram sent the same message a second time.
      if (!(await arrival)) return;
    }
    this.handleUpdate(update);
  }

  private async keep(message: TelegramMessage) {
    try {
      await PayrollChatInbox.create({
        chatId: message.chat.id,
        messageId: message.message_id,
        message,
        heldBy: THIS_SERVER,
        receivedAt: new Date(),
      });
      return true;
    } catch (error) {
      if ((error as { code?: number }).code === MONGO_DUPLICATE_KEY) return false;
      throw error;
    }
  }

  /** These messages have been dealt with and need not survive a restart any more. */
  private settle(messages: TelegramMessage[]) {
    if (messages.length === 0) return;
    void PayrollChatInbox.deleteMany({
      chatId: messages[0].chat.id,
      messageId: { $in: messages.map((message) => message.message_id) },
    }).catch((error) => logger.error(`Payroll chat could not clear its inbox: ${error}`));
  }

  /**
   * Picks up what an earlier server process had received and not finished: messages still
   * being gathered, held for a PIN, or in the middle of being answered when it stopped.
   */
  async resumeInbox() {
    const left = await PayrollChatInbox.find({ heldBy: { $ne: THIS_SERVER } })
      .sort({ receivedAt: 1, messageId: 1 })
      .lean();
    const apologisedTo = new Set<number>();
    let resumed = 0;

    for (const kept of left) {
      // Claimed first, so a second pass or another server does not take it too.
      const claimed = await PayrollChatInbox.updateOne(
        { _id: kept._id, heldBy: kept.heldBy },
        { $set: { heldBy: THIS_SERVER } }
      );
      if (claimed.modifiedCount === 0) continue;

      const message = kept.message as TelegramMessage;
      const isFresh =
        Date.now() - kept.receivedAt.getTime() < ANSWER_AFTER_RESTART_WITHIN_MS;
      if (isFresh) {
        this.onMessage(message, true);
        resumed++;
        continue;
      }

      await PayrollChatInbox.deleteOne({ _id: kept._id });
      const userId = message.from?.id;
      if (!userId || apologisedTo.has(kept.chatId) || !(await isAllowed(userId))) continue;
      apologisedTo.add(kept.chatId);
      await telegramClient
        .sendMessage(
          kept.chatId,
          "Sorry, I was restarted before I could answer your last message. Please send it again."
        )
        .catch(() => undefined);
    }

    if (left.length > 0) {
      logger.info(
        `Payroll chat picked up ${resumed} unanswered messages after a restart and asked ${apologisedTo.size} people to send theirs again`
      );
    }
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

  private onMessage(message: TelegramMessage, isAfterRestart = false) {
    const chatId = message.chat.id;
    const userId = message.from?.id;
    if (message.chat.type !== "private" || !userId) return;

    // One message at a time through the door and the PIN, so a burst of guesses is counted
    // guess by guess.
    const next = (this.gates.get(chatId) ?? Promise.resolve())
      .then(async () => {
        if (!(await this.admit(message, userId)) || message.contact) {
          this.settle([message]);
        } else if (await this.passPin(message, userId, isAfterRestart)) {
          this.gather(chatId, userId, message);
        } else if (!this.heldWhileLocked.get(chatId)?.includes(message)) {
          this.settle([message]);
        }
      })
      .catch((error) => logger.error(`Payroll chat ${chatId}: ${error}`))
      .finally(() => {
        if (this.gates.get(chatId) === next) this.gates.delete(chatId);
      });
    this.gates.set(chatId, next);
  }

  /** Tells the people named in TELEGRAM_ALLOWED_USER_IDS about something another person did. */
  private async tellOwners(words: string, ...exceptUserIds: number[]) {
    for (const ownerId of allowedUserIds()) {
      if (exceptUserIds.includes(ownerId)) continue;
      await telegramClient.sendMessage(ownerId, words).catch(() => undefined);
    }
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
        void this.tellOwners(
          `${nameOf(message)} (number ending ${phone.slice(-4)}) now has access to this payroll chat.`,
          userId
        );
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
    // A stranger who keeps writing gets one answer a minute, not one per message.
    const lastAnswer = this.turnedAwayAt.get(userId) ?? 0;
    if (!contact && Date.now() - lastAnswer < STRANGER_REPLY_GAP_MS) return false;
    if (this.turnedAwayAt.size > 1000) this.turnedAwayAt.clear();
    this.turnedAwayAt.set(userId, Date.now());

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
   * The chat locks after fifteen quiet minutes. What arrives while it is locked is held and
   * handled once the PIN is in, so nobody has to send a list twice. A message that is a PIN
   * is deleted from the chat and never reaches the model.
   */
  private async passPin(
    message: TelegramMessage,
    userId: number,
    isAfterRestart = false
  ) {
    const chatId = message.chat.id;
    const { status, wasAsked } = await pinService.look(userId);
    const text = (message.text ?? "").trim();
    const pin = PIN_PATTERN.test(text) ? text : null;
    const forget = () => telegramClient.deleteMessage(chatId, message.message_id);

    if (status === "open") {
      // The PIN sent a second time must not reach the model or stay in the chat.
      if (pin && (await pinService.isPin(userId, pin))) {
        await forget();
        return false;
      }
      await pinService.touch(userId);
      return true;
    }

    const name = nameOf(message);
    // The PIN was already asked for before the restart: the message goes back to waiting
    // for it without asking twice.
    const say = async (words: string) => {
      if (!isAfterRestart) await telegramClient.sendMessage(chatId, words);
    };
    const hold = () => {
      const held = [...(this.heldWhileLocked.get(chatId) ?? []), message];
      this.settle(held.slice(0, -HELD_WHILE_LOCKED));
      this.heldWhileLocked.set(chatId, held.slice(-HELD_WHILE_LOCKED));
    };

    if (!pin && FORGOT_PIN.test(text) && (status === "locked" || status === "blocked")) {
      await say(FORGOT_PIN_REPLY);
      return false;
    }

    if (status === "blocked") {
      if (pin) await forget();
      await say(blockedWords(await pinService.blockedForMs(userId)));
      return false;
    }

    if (!pin) {
      hold();
      if (status === "locked") await pinService.markAsked(userId);
      await say(pinPrompt(status, name));
      return false;
    }
    if (status !== "locked") await forget();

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

    const check = await pinService.verify(userId, pin, wasAsked);
    // A number sent before the chat had asked for the PIN is an amount, not a guess.
    if (check.result === "not_a_try") {
      hold();
      await say(pinPrompt("locked", name));
      return false;
    }
    await forget();

    if (check.result === "wrong") {
      const { triesLeft } = check;
      await say(
        `That's not it. You have ${triesLeft} more ${triesLeft === 1 ? "try" : "tries"}.`
      );
      return false;
    }
    if (check.result === "blocked") {
      await say(blockedWords(check.forMs));
      if (check.isNew) {
        await this.tellOwners(
          `${name} was locked out of this payroll chat for ${howLong(check.forMs)} after too many wrong PINs.`,
          userId
        );
      }
      return false;
    }

    if (this.releaseHeld(chatId, userId)) return false;
    const tappedAt = this.tappedWhileLockedAt.get(chatId) ?? 0;
    this.tappedWhileLockedAt.delete(chatId);
    await say(
      Date.now() - tappedAt < TAP_REMEMBERED_MS
        ? "Thanks. Tap the button again and I'll carry on."
        : `Thanks. ${WHAT_NEXT}`
    );
    return false;
  }

  /** Hands on what was waiting for the PIN. True when something real was waiting. */
  private releaseHeld(chatId: number, userId: number) {
    const waiting = this.heldWhileLocked.get(chatId) ?? [];
    const held = waiting.filter((message) => !isJustHello(message));
    this.settle(waiting.filter(isJustHello));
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
    // The wait counts from when the message reached the server, so the time spent keeping it
    // and checking the PIN is part of the wait instead of added to it.
    const arrivedAt = this.arrivedAt.get(message) ?? Date.now();
    const receivedAt = pending?.receivedAt ?? arrivedAt;
    const messages = [...(pending?.messages ?? []), message];
    const hasFiles = messages.some((sent) => sent.photo || sent.document);
    const wait = (hasFiles ? GATHER_FILES_MS : GATHER_MS) - (Date.now() - arrivedAt);

    const go = () => {
      // Another message from this chat is still on its way in: it belongs with these.
      if (this.arrivals.has(chatId) || this.gates.has(chatId)) {
        const timer = setTimeout(go, STILL_ARRIVING_MS);
        this.gathering.set(chatId, { messages, timer, receivedAt });
        return;
      }
      this.gathering.delete(chatId);
      this.enqueue(chatId, () =>
        this.onRequest(chatId, userId, messages, receivedAt).finally(() =>
          this.settle(messages)
        )
      );
    };
    const timer = setTimeout(go, Math.max(0, wait));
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
      const balance = await freshBalance().catch((error) => {
        logger.error(`Payroll chat could not read the balance: ${error}`);
        return null;
      });
      await telegramClient.sendMessage(
        chatId,
        balance
          ? `Your balance is ${naira(balance.availableKobo)}.${balance.pendingKobo > 0 ? ` Another ${naira(balance.pendingKobo)} is on its way in.` : ""}`
          : "Sorry, I couldn't check your balance just now. Please try again in a moment."
      );
      return;
    }

    const hasSomethingToRead = messages.some(
      (message) =>
        message.photo || message.document || message.voice || message.audio
    );
    if (!typed && !hasSomethingToRead) {
      await telegramClient.sendMessage(
        chatId,
        "Sorry, I can't read that one. I work with text, photos, PDFs and voice notes."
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
        { chatId, userId, isOwner: allowedUserIds().has(userId) },
        { text, files, userName: messages[0].from?.first_name },
        this.actionsFor(chatId)
      );
      for (const part of splitReply(answer)) {
        await telegramClient.sendMessage(chatId, part);
      }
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
        throw new UnreadableFile(
          "Sorry, I couldn't make out that voice note. Could you say it again?"
        );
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
        throw new UnreadableFile(cannotOpen(mimeType));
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
      throw new UnreadableFile(
        /too large/i.test((error as Error).message)
          ? "That file is too big for me to open. Anything under 15 MB is fine."
          : "Sorry, that file didn't come through. Could you send it again?"
      );
    }
  }

  /**
   * Someone asked for alone whose last payment failed and is still held gets the reason and,
   * when that payment was made from this chat, its two buttons again.
   */
  private async sayHeldPayment(chatId: number, plan: IPayPlan) {
    const [line] = plan.lines;
    const isOnlyThat =
      plan.lines.length === 1 && line.employee && line.blockedReason?.endsWith(STILL_WAITING);
    if (!isOnlyThat) return undefined;

    const held = await Transaction.findOne({
      employee: line.employee,
      status: TransactionStatus.FAILED,
      fundsLocation: FundsLocation.EMPLOYEE_BALANCE,
      "providerMeta.mode": bachsClient.mode,
    })
      .sort({ _id: -1 })
      .lean();
    if (!held) return undefined;

    const wasPaidHere = Boolean(await this.planOf(String(held._id), chatId));
    const earlier = `${line.name}'s earlier ${naira(held.amountInKobo)} didn't go through and is still waiting.`;
    const said = wasPaidHere
      ? `${earlier} Tap Try again or Cancel on it first, then I can send a new one.`
      : `${earlier} Try it again or return it on the portal first, then I can send a new one.`;
    await telegramClient.sendMessage(chatId, escapeHtml(said), {
      html: true,
      buttons: wasPaidHere
        ? [
            [
              { text: "Try again", callback_data: `retry:${held._id}` },
              { text: "Cancel", callback_data: `return:${held._id}` },
            ],
          ]
        : undefined,
    });
    return said;
  }

  private actionsFor(chatId: number): ChatActions {
    return {
      showPlan: async (plan, options = {}) => {
        const totals = await payPlanService.totals(plan);
        const isDraft =
          plan.status === PayPlanStatus.DRAFT && plan.expiresAt > new Date();
        const oldCards = [...(options.replacedCards ?? [])];
        if (isDraft && plan.cardMessageId) oldCards.push(plan.cardMessageId);
        for (const messageId of oldCards) {
          await telegramClient.removeButtons(chatId, messageId).catch(() => undefined);
        }

        const payCount = plan.lines.filter((line) => !line.blockedReason).length;
        // Nobody can be paid yet: the model asks for what is missing, and a card adds nothing.
        if (payCount === 0) {
          return { ...totals, said: await this.sayHeldPayment(chatId, plan) };
        }
        if (isDraft) payPlanService.setUpInBackground(plan);
        const sayCautions = async () => {
          const said = isDraft ? renderCautions(plan) : null;
          if (said) await telegramClient.sendMessage(chatId, said, { html: true });
          return { ...totals, said: said ?? undefined };
        };
        if (payCount > LONG_PLAN) {
          const sent = await telegramClient.sendDocument(
            chatId,
            {
              name: "payment-list.pdf",
              data: await renderPlanPdf(plan, totals),
              mimeType: "application/pdf",
            },
            renderPlanSummary(plan, totals),
            { html: true, buttons: isDraft ? planButtons(plan, totals) : undefined }
          );
          if (isDraft) await payPlanService.setCardMessage(plan._id, sent.message_id);
          return sayCautions();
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

        return sayCautions();
      },
      showStaffChange: async (change, replacedCards) => {
        for (const messageId of replacedCards) {
          await telegramClient.removeButtons(chatId, messageId).catch(() => undefined);
        }
        const ready = readyItems(change);
        // Nothing can be changed yet: the model says why, and a card adds nothing.
        if (ready.length === 0) return false;

        const offer = this.salaryOffers.get(chatId);
        const answersOffer = ready.some(
          (item) =>
            item.action === "update" &&
            item.set?.salary !== undefined &&
            offer?.employeeIds.includes(String(item.employee))
        );
        if (offer && answersOffer) {
          this.salaryOffers.delete(chatId);
          await telegramClient.removeButtons(chatId, offer.messageId).catch(() => undefined);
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
        return true;
      },
      showScheduled: async (plans) => {
        for (const plan of plans) {
          const scheduledBy =
            plan.chatId === chatId ? undefined : await this.schedulerName(plan);
          await telegramClient.sendMessage(chatId, renderScheduledItem(plan, scheduledBy), {
            html: true,
            buttons: scheduledButtons(plan),
          });
        }
      },
      askToMove: async (plan, to) => {
        await telegramClient.sendMessage(chatId, renderMoveQuestion(plan, to), {
          html: true,
          buttons: moveButtons(plan, to),
        });
      },
      sendFile: async (file, caption) => {
        await telegramClient.sendDocument(
          chatId,
          { ...file, mimeType: "application/pdf" },
          escapeHtml(caption),
          { html: true }
        );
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
      this.tappedWhileLockedAt.set(chatId, Date.now());
      if (pinStatus === "locked") await pinService.markAsked(userId);
      await telegramClient.sendMessage(
        chatId,
        pinStatus === "locked"
          ? "Please enter your PIN so we can continue."
          : pinStatus === "blocked"
            ? blockedWords(await pinService.blockedForMs(userId))
            : pinPrompt(pinStatus, firstName.trim() || "there")
      );
      return;
    }
    await pinService.touch(userId);

    const [action, id, extra] = data.split(":");
    await telegramClient.answerCallback(callbackId);
    // An owner may stop, skip or move what anyone scheduled; everyone else only their own.
    const reach = allowedUserIds().has(userId) ? null : chatId;
    const who = firstName.trim() || "Someone";

    try {
      if (action === "pay") await this.pay(chatId, userId, firstName, id, message.message_id);
      else if (action === "schedule") {
        await this.schedule(chatId, userId, firstName, id, message.message_id);
      } else if (action === "unschedule") {
        const stopped = await payPlanService.unschedule(id, reach);
        await telegramClient.removeButtons(chatId, message.message_id);
        await this.tell(
          chatId,
          !stopped
            ? await this.whyNotCancelled(id, reach, true)
            : stopped.earlierWentOut
              ? renderStoppedLater()
              : renderUnscheduled(stopped.plan)
        );
        if (stopped) {
          const { plan } = stopped;
          const isRepeat = Boolean(plan.repeat) || stopped.earlierWentOut;
          const when = whenText(plan.sendAt ?? new Date());
          await this.tellOthers(
            plan,
            userId,
            isRepeat
              ? `${who} stopped the repeating payment of ${sumAndPeople(plan)}.`
              : `${who} cancelled the payment of ${sumAndPeople(plan)} scheduled for ${when}.`,
            isRepeat
              ? `${who} stopped the repeating payment of ${sumAndPeople(plan)} that you scheduled.`
              : `${who} cancelled the payment of ${sumAndPeople(plan)} that you scheduled for ${when}.`
          );
        }
      } else if (action === "split") {
        await this.split(chatId, userId, firstName, id, message.message_id);
      } else if (action === "skip") {
        const skipped = await payPlanService.skip(id, reach);
        // The button of one that has gone out: nothing is skipped, the coming one is shown.
        const coming = skipped ? null : await payPlanService.comingOfSeries(id, reach);
        await telegramClient.removeButtons(chatId, message.message_id);
        await this.tell(
          chatId,
          skipped
            ? renderSkipped(skipped.plan, skipped.skipped)
            : coming
              ? renderAlreadyGone(coming)
              : await this.whyNotCancelled(id, reach, true),
          skipped ? scheduledButtons(skipped.plan) : coming ? scheduledButtons(coming) : undefined
        );
        if (skipped) {
          const after = `The one after is on ${whenText(skipped.plan.sendAt ?? new Date())}.`;
          const what = `${who} skipped the next one of the repeating payment of ${sumAndPeople(skipped.plan)}`;
          await this.tellOthers(
            skipped.plan,
            userId,
            `${what}. ${after}`,
            `${what} that you scheduled. ${after}`
          );
        }
      } else if (action === "move") {
        const moved = await payPlanService.move(id, reach, new Date(Number(extra) * 60_000));
        await telegramClient.removeButtons(chatId, message.message_id);
        await this.tell(
          chatId,
          moved
            ? renderMoved(moved)
            : "I couldn't move that one: it is no longer scheduled, or that time has passed.",
          moved ? scheduledButtons(moved) : undefined
        );
        if (moved) {
          const to = whenText(moved.sendAt ?? new Date());
          await this.tellOthers(
            moved,
            userId,
            `${who} moved the scheduled payment of ${sumAndPeople(moved)}. It will now be sent on ${to}.`,
            `${who} moved the payment of ${sumAndPeople(moved)} that you scheduled. It will now be sent on ${to}.`
          );
        }
      } else if (action === "nomove") {
        await telegramClient.removeButtons(chatId, message.message_id);
        await telegramClient.sendMessage(chatId, "Okay, left as it is.");
      } else if (action === "cancel") await this.cancel(chatId, id, message.message_id);
      else if (action === "retry") await this.retry(chatId, id, message.message_id);
      else if (action === "return") await this.returnMoney(chatId, id, message.message_id);
      else if (action === "staff") await this.applyStaffChange(chatId, id, message.message_id);
      else if (action === "addstaff") {
        const added = await payPlanService.addNewPeopleToStaff(id, chatId);
        await telegramClient.removeButtons(chatId, message.message_id);
        await this.tell(chatId, renderAdded(added));
      } else if (action === "setsalary") {
        this.salaryOffers.delete(chatId);
        const lines = await payPlanService.updateSalariesFromPlan(id, chatId);
        await telegramClient.removeButtons(chatId, message.message_id);
        await this.tell(chatId, renderSalariesUpdated(lines));
      } else if (action === "nosalary" || action === "nostaff") {
        if (action === "nosalary") this.salaryOffers.delete(chatId);
        await telegramClient.removeButtons(chatId, message.message_id);
        await this.tell(chatId, "Okay.");
      } else if (action === "staffcancel") {
        const wasWaiting = await staffChangeService.cancel(id, chatId);
        await telegramClient.removeButtons(chatId, message.message_id);
        await telegramClient.sendMessage(
          chatId,
          wasWaiting ? "Okay, cancelled." : await staffChangeService.whyNotWaiting(id, chatId)
        );
      }
    } catch (error) {
      if (!(error as { isOperational?: boolean }).isOperational) {
        logger.error(`Payroll chat button ${action} failed: ${error}`);
      }
      await telegramClient.sendMessage(chatId, messageOf(error));
    }
  }

  private async pay(
    chatId: number,
    userId: number,
    firstName: string,
    planId: string,
    cardMessageId: number
  ) {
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
      const current = await payPlanService.findForChat(planId, chatId).catch(() => null);
      const isSecondTap =
        current !== null &&
        [PayPlanStatus.STARTING, PayPlanStatus.PAYING].includes(current.status) &&
        Date.now() - current.updatedAt.getTime() < SECOND_TAP_MS;
      // The first tap is already answering, so a second one right behind it adds nothing.
      if (isSecondTap) {
        await telegramClient.deleteMessage(chatId, status.message_id);
        return;
      }

      const isShort = /^Insufficient balance/i.test((error as Error).message ?? "");
      const shortKobo =
        isShort && current
          ? (await payPlanService.totals(current).catch(() => null))?.shortKobo ?? 0
          : 0;
      await telegramClient.editMessage(
        chatId,
        status.message_id,
        !isShort
          ? messageOf(error)
          : shortKobo > 0
            ? shortfallLine(shortKobo)
            : "You don't have enough money to make this payment."
      );
      return;
    }
    this.watchCloselyUntil = Date.now() + CLOSE_WATCH_FOR_MS;
    logger.info(`Pay plan ${planId}: started ${seconds(Date.now() - tappedAt)} after the tap`);
    await removeButtons();

    await payPlanService.update(plan._id, {
      progressMessageId: status.message_id,
      lastProgress: SENDING,
    });

    const lines = payableLines(plan);
    const sumKobo = lines.reduce((sum, line) => sum + line.amountKobo, 0);
    await this.tellOwners(
      `${firstName.trim() || "Someone"} started a payment of ${naira(sumKobo)} to ${people(lines.length)} from this payroll chat.`,
      userId
    );
  }

  private async schedule(
    chatId: number,
    userId: number,
    firstName: string,
    planId: string,
    cardMessageId: number
  ) {
    const plan = await payPlanService.schedule(planId, chatId, userId);
    await telegramClient.removeButtons(chatId, cardMessageId).catch(() => undefined);
    await this.tell(chatId, renderScheduled(plan), scheduledButtons(plan));

    const lines = payableLines(plan);
    const sumKobo = lines.reduce((sum, line) => sum + line.amountKobo, 0);
    await this.tellOwners(
      `${firstName.trim() || "Someone"} scheduled a payment of ${naira(sumKobo)} to ${people(lines.length)} for ${whenText(plan.sendAt ?? new Date())} from this payroll chat.`,
      userId
    );
  }

  /**
   * Carries out the split offered on a plan that was over the daily limit: the part for now
   * is paid as a tap on Pay would pay it, and each later part is confirmed as scheduled.
   */
  private async split(
    chatId: number,
    userId: number,
    firstName: string,
    planId: string,
    cardMessageId: number
  ) {
    const { now, later } = await payPlanService.split(planId, chatId, userId);
    await telegramClient.removeButtons(chatId, cardMessageId).catch(() => undefined);

    if (now) {
      await this.pay(chatId, userId, firstName, String(now._id), cardMessageId);
      // A part that could not start is still waiting, and needs its own button to be paid.
      const after = await payPlanService.findForChat(String(now._id), chatId);
      if (after.status === PayPlanStatus.DRAFT) await this.actionsFor(chatId).showPlan(after);
    }
    for (const plan of later) {
      await this.tell(chatId, renderScheduled(plan), scheduledButtons(plan));
    }

    const laterKobo = later
      .flatMap((plan) => payableLines(plan))
      .reduce((sum, line) => sum + line.amountKobo, 0);
    if (later.length > 0) {
      await this.tellOwners(
        `${firstName.trim() || "Someone"} scheduled ${naira(laterKobo)} in ${later.length === 1 ? "a payment" : `${later.length} payments`} for later days from this payroll chat.`,
        userId
      );
    }
  }

  /**
   * Sends the scheduled payments whose time has come. The tap that scheduled each one was
   * the approval; the pay code's own checks (balance, bank details, unfinished payments) run
   * again now. One that cannot be sent comes back as an ordinary request with a Pay button.
   */
  private async sendDue() {
    const seen: string[] = [];
    for (;;) {
      const plan = await payPlanService.claimNextDue(seen);
      if (!plan) return;
      seen.push(String(plan._id));

      const when = whenText(plan.sendAt ?? new Date());
      // The tap was the approval, and it stands only while the person who tapped is let in.
      const scheduler = plan.scheduledBy ?? plan.requestedBy;
      const mayStillPay = await isAllowed(scheduler).catch(() => null);
      if (mayStillPay === null) {
        await payPlanService.putBack(plan._id);
        continue;
      }
      if (!mayStillPay) {
        await payPlanService.dropClaimed(plan._id, LOST_ACCESS);
        logger.info(`Scheduled pay plan ${plan._id} was cancelled: ${LOST_ACCESS}`);
        await this.tellOwners(lostAccessWords(plan), NOBODY);
        continue;
      }
      const status = await telegramClient
        .sendMessage(plan.chatId, `Sending the payment you scheduled for ${when}…`)
        .catch(() => null);
      try {
        const started = await payPlanService.startScheduled(plan);
        this.watchCloselyUntil = Date.now() + CLOSE_WATCH_FOR_MS;
        await payPlanService.update(started._id, {
          progressMessageId: status?.message_id ?? null,
          lastProgress: SENDING,
        });
        // Who a repeat leaves out is settled only now, which may be after its reminder.
        const leftOut = plan.repeat && (plan.occurrence ?? 0) > 0 ? renderLeftOut(started) : [];
        if (leftOut.length > 0) {
          await this.tell(plan.chatId, leftOut.join("\n")).catch((failure) =>
            logger.error(`Scheduled pay plan ${plan._id}: could not say who was left out: ${failure}`)
          );
        }
        await this.tellOwners(
          `The payment of ${sumAndPeople(started)} that ${await this.schedulerName(plan).catch(() => "someone")} scheduled for ${when} is being sent now.`,
          scheduler
        );
      } catch (error) {
        if (!(error as { isOperational?: boolean }).isOperational) {
          logger.error(`Scheduled pay plan ${plan._id} could not start: ${error}`);
        }
        await this.sayNotSent(String(plan._id)).catch((failure) =>
          logger.error(`Scheduled pay plan ${plan._id}: could not say it was not sent: ${failure}`)
        );
      }
    }
  }

  /** Tries again to tell each chat that still has not heard its scheduled payment was not sent. */
  private async retryNotSent() {
    for (const plan of await payPlanService.owedNotSent()) {
      const id = String(plan._id);
      if (Date.now() < (this.tryAgainAt.get(id) ?? 0)) continue;
      await this.sayNotSent(id).catch((failure) =>
        logger.error(`Scheduled pay plan ${id}: still could not say it was not sent: ${failure}`)
      );
    }
  }

  /** Says, about an hour ahead, what is about to go out, with the buttons to stop it. */
  private async sendReminders() {
    const now = Date.now();
    const notYet = [...this.tryAgainAt].filter(([, at]) => now < at).map(([id]) => id);
    for (const claimed of await payPlanService.claimReminders(notYet)) {
      try {
        if (!(await isAllowed(claimed.scheduledBy ?? claimed.requestedBy))) {
          const stopped = await payPlanService.unschedule(String(claimed._id), null);
          if (stopped) {
            logger.info(`Scheduled pay plan ${claimed._id} was cancelled: ${LOST_ACCESS}`);
            await this.tellOwners(lostAccessWords(claimed), NOBODY);
          }
          continue;
        }
        const isRepeated = Boolean(claimed.repeat) && (claimed.occurrence ?? 0) > 0;
        const plan = await payPlanService.withScheduledNotes(
          isRepeated ? await payPlanService.refreshLines(claimed) : claimed
        );
        const [totals, paid] = await Promise.all([
          payPlanService.totals(plan),
          payPlanService.paidSince(plan),
        ]);
        await this.tell(plan.chatId, renderReminder(plan, totals, paid), scheduledButtons(plan));
        this.tryAgainAt.delete(String(claimed._id));
      } catch (error) {
        logger.error(`Scheduled pay plan ${claimed._id}: no reminder was sent: ${error}`);
        // Unmarked, so a later pass tries again while there is still time before it goes out.
        if (!willNeverDeliver(error)) {
          this.tryAgainAt.set(String(claimed._id), Date.now() + TRY_AGAIN_AFTER_MS);
          await payPlanService
            .update(claimed._id, { reminderSent: false })
            .catch(() => undefined);
        }
      }
    }
  }

  /**
   * Tells a chat that its scheduled payment was not sent, and shows it again with a Pay
   * button. The plan keeps the debt until this gets through, so it is said on a later pass
   * when Telegram cannot be reached now.
   */
  private async sayNotSent(planId: string) {
    const waiting = await payPlanService.findForChat(planId, null);
    const owed = waiting.owedNotSent;
    if (!owed) return;

    const when = whenText(owed.due);
    const error = { message: waiting.failureReason ?? "", isOperational: owed.isOperational };
    const isShort = /^Insufficient balance/i.test(error.message);
    const shortKobo = isShort
      ? ((await payPlanService.totals(waiting).catch(() => null))?.shortKobo ?? 0)
      : 0;
    const why = (
      !isShort
        ? messageOf(error)
        : shortKobo > 0
          ? shortfallLine(shortKobo)
          : "You don't have enough money to make this payment."
    ).replace(/, so I haven't sent it\.$/, ".");
    // With nobody left to pay, the reason is each person's own.
    const leftOut = payableLines(waiting).length === 0 ? renderLeftOut(waiting) : [];

    try {
      // Its hour to be paid by hand starts when the chat hears of it, not when it failed.
      if (waiting.status === PayPlanStatus.DRAFT) {
        waiting.expiresAt = new Date(Date.now() + NOT_SENT_PAYABLE_FOR_MS);
        await payPlanService.update(waiting._id, { expiresAt: waiting.expiresAt });
      }
      if (!this.saidNotSent.has(planId)) {
        await this.tell(
          waiting.chatId,
          [
            escapeHtml(
              `I couldn't send the payment you scheduled for ${when}, so nothing was sent. ${why}`
            ),
            ...leftOut,
          ].join("\n")
        );
        this.saidNotSent.add(planId);
      }
      await this.actionsFor(waiting.chatId).showPlan(waiting);
    } catch (failure) {
      if (!willNeverDeliver(failure)) {
        this.tryAgainAt.set(planId, Date.now() + TRY_AGAIN_AFTER_MS);
        throw failure;
      }
      logger.error(`Scheduled pay plan ${planId}: "not sent" can never be delivered: ${failure}`);
      // 400: Telegram will never take that message, so the little that is certain is said plainly.
      if ((failure as { status?: number }).status === 400 && !this.saidNotSent.has(planId)) {
        await telegramClient
          .sendMessage(
            waiting.chatId,
            `I couldn't send the payment you scheduled for ${when}, so nothing was sent.`
          )
          .catch(() => undefined);
      }
    }
    this.saidNotSent.delete(planId);
    this.tryAgainAt.delete(planId);
    await payPlanService.update(waiting._id, { owedNotSent: null });

    const scheduler = waiting.scheduledBy ?? waiting.requestedBy;
    await this.tellOwners(
      `The payment of ${sumAndPeople(waiting)} that ${await this.schedulerName(waiting).catch(() => "someone")} scheduled for ${when} was not sent. ${why}`,
      scheduler
    );
  }

  private async cancel(chatId: number, planId: string, cardMessageId: number) {
    const wasCancelled = await payPlanService.cancel(planId, chatId);
    await telegramClient.removeButtons(chatId, cardMessageId);
    await telegramClient.sendMessage(
      chatId,
      wasCancelled ? "Okay, cancelled." : await this.whyNotCancelled(planId, chatId)
    );
  }

  private async schedulerName(plan: IPayPlan) {
    const chat = await PayrollChat.findOne({ chatId: plan.chatId }).select("name").lean();
    if (chat?.name) return chat.name;
    const member = await PayrollChatMember.findOne({ userId: plan.scheduledBy ?? plan.requestedBy })
      .select("name")
      .lean();
    return member?.name ?? "someone else";
  }

  /**
   * After someone cancels, skips or moves a scheduled payment: tells the owners, and the
   * person who scheduled it when that is someone else. Nobody is told twice.
   */
  private async tellOthers(plan: IPayPlan, byUserId: number, toOwners: string, toScheduler: string) {
    const scheduler = plan.scheduledBy ?? plan.requestedBy;
    try {
      if (plan.chatId !== byUserId && (await isAllowed(scheduler))) {
        await this.tell(plan.chatId, escapeHtml(toScheduler));
      }
    } catch (error) {
      logger.error(`Scheduled pay plan ${plan._id}: could not tell who scheduled it: ${error}`);
    }
    await this.tellOwners(toOwners, byUserId, plan.chatId);
  }

  private async whyNotCancelled(planId: string, chatId: number | null, isScheduleButton = false) {
    const plan = await payPlanService.findForChat(planId, chatId).catch(() => null);
    if (!plan) return "I can't find that one any more.";
    if (plan.status === PayPlanStatus.CANCELLED) return "That one's already cancelled.";
    if (plan.status === PayPlanStatus.SCHEDULED) {
      return "That one is scheduled. Its own buttons cancel or skip it.";
    }
    // The button of a repeating payment whose later ones are already stopped or finished.
    if (isScheduleButton && plan.series) return "Nothing more is scheduled from that one.";
    return [PayPlanStatus.STARTING, PayPlanStatus.PAYING, PayPlanStatus.DONE].includes(plan.status)
      ? "That one has already been sent, so it can't be cancelled."
      : payPlanService.whyNotWaiting(plan);
  }

  private async applyStaffChange(chatId: number, changeId: string, cardMessageId: number) {
    try {
      const outcome = await staffChangeService.apply(changeId, chatId);
      await telegramClient.sendMessage(chatId, renderStaffDone(outcome));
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

    const returned = await payrollService.returnFunds(transactionId);
    const progress = await this.progress(plan);
    await telegramClient.setButtons(chatId, messageId, resultButtons(progress));
    const whose = progress.returned.find((tx) => String(tx._id) === transactionId);
    await this.tell(
      chatId,
      returned && whose
        ? `${escapeHtml(whose.employee.name)}'s ${naira(returned.amountInKobo)} is back in your balance.`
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
      await this.sendDue().catch((error) =>
        logger.error(`Payroll chat scheduled payments: ${error}`)
      );
      await this.sendReminders().catch((error) =>
        logger.error(`Payroll chat reminders: ${error}`)
      );
      await this.retryNotSent().catch((error) =>
        logger.error(`Payroll chat "not sent" messages: ${error}`)
      );

      for (const plan of await payPlanService.recoverStalledStarts()) {
        await telegramClient.sendMessage(
          plan.chatId,
          "Sorry, that last payment didn't start, so nothing was sent. Ask me again when you're ready."
        );
      }

      const paying = await payPlanService.payingPlans();
      if (paying.length > 0 && Date.now() - this.lastResultCheckAt > RESULT_CHECK_MS) {
        this.lastResultCheckAt = Date.now();
        // Each check touches the payments it looks at. Skipping those touched within a whole
        // interval would pass over them every other time, so only half an interval is skipped.
        await payrollService
          .reconcile({ minAgeMs: RESULT_CHECK_MS / 2 })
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

    // Told first and marked done after, so a result that could not be sent is sent on the
    // next pass instead of being lost. Someone who has blocked the bot cannot be told at all.
    try {
      const texts = renderResult(progress);
      for (const [index, text] of texts.entries()) {
        const isLast = index === texts.length - 1;
        await this.tell(plan.chatId, text, isLast ? resultButtons(progress) : undefined);
      }
    } catch (error) {
      // 403: the bot was blocked. 400: Telegram will never take this message, so say the
      // little that is certain. Anything else may pass next time.
      const status = (error as { status?: number }).status;
      if (status !== 403 && status !== 400) throw error;
      logger.error(`Pay plan ${plan._id}: the result could not be delivered: ${error}`);
      if (status === 400) {
        await telegramClient.sendMessage(
          plan.chatId,
          `That payment has finished: ${progress.paid.length} of ${progress.total} were paid. I could not show the details here, so please check the portal.`
        );
      }
    }
    await payPlanService.update(plan._id, { status: PayPlanStatus.DONE });
    if (plan.progressMessageId) {
      await telegramClient.deleteMessage(plan.chatId, plan.progressMessageId);
    }
    await this.logPaymentTimes(plan).catch(() => undefined);

    const paidIds = progress.paid.map((tx) => String(tx.employee._id));
    await this.ask(plan, paidIds).catch((error) =>
      logger.error(`Pay plan ${plan._id}: could not ask what to keep: ${error}`)
    );
  }

  /** After a payment: whether to add new people to staff, and whether to update salaries. */
  private async ask(plan: IPayPlan, paidIds: string[]) {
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
      const sent = await this.tell(
        plan.chatId,
        renderSalaryOffer(differences),
        salaryOfferButtons(plan._id, differences.length)
      );
      this.salaryOffers.set(plan.chatId, {
        messageId: sent.message_id,
        employeeIds: differences.map((line) => String(line.employee)),
      });
    }
  }

  /** Says something the model should know was said when the user answers it in words. */
  private async tell(chatId: number, words: string, buttons?: InlineKeyboard) {
    const sent = await telegramClient.sendMessage(chatId, words, { html: true, buttons });
    await payrollChatAgent
      .remember(chatId, words)
      .catch((error) => logger.error(`Payroll chat could not note a message: ${error}`));
    return sent;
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
    // Read from the payments, so a salary returned on the portal or just before a restart
    // counts too.
    const justReturned = await Transaction.exists({
      status: TransactionStatus.REVERSED,
      updatedAt: { $gte: new Date(Date.now() - QUIET_AFTER_RETURN_MS) },
    });
    const isOwnDoing =
      Boolean(justReturned) || (await payPlanService.payingPlans()).length > 0;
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
