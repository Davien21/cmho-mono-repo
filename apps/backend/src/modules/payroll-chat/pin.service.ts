import bcrypt from "bcrypt";
import mongoose from "mongoose";
import { PayrollChatState } from "./payroll-chat.model";

const { Schema, model } = mongoose;

/** How long the chat stays open after the last message or tap. */
const OPEN_FOR_MS = 10 * 60 * 1000;
const CONFIRM_WITHIN_MS = 5 * 60 * 1000;
const MAX_WRONG_TRIES = 5;
// Each block in a row lasts longer, so guessing a few at a time for days gets nowhere.
const BLOCK_FOR_MS = [15 * 60 * 1000, 60 * 60 * 1000, 24 * 60 * 60 * 1000];
const HASH_ROUNDS = 10;

interface IPayrollChatPin {
  userId: number;
  hash?: string | null;
  candidateHash?: string | null;
  candidateAt?: Date | null;
  wrongTries: number;
  /** Blocks since the last right PIN. */
  blocks: number;
  blockedUntil?: Date | null;
  openUntil?: Date | null;
  /** When the locked chat last asked for the PIN. Null until it has. */
  askedAt?: Date | null;
}

const pinSchema = new Schema<IPayrollChatPin>(
  {
    userId: { type: Number, required: true, unique: true },
    hash: { type: String, default: null },
    candidateHash: { type: String, default: null },
    candidateAt: { type: Date, default: null },
    wrongTries: { type: Number, default: 0 },
    blocks: { type: Number, default: 0 },
    blockedUntil: { type: Date, default: null },
    openUntil: { type: Date, default: null },
    askedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

const PayrollChatPin = model<IPayrollChatPin>("PayrollChatPin", pinSchema);

export type PinStatus = "unset" | "confirming" | "blocked" | "locked" | "open";

export type PinCheck =
  | { result: "open" }
  /** Sent before the chat had asked for the PIN, and not the PIN: an ordinary message. */
  | { result: "not_a_try" }
  | { result: "wrong"; triesLeft: number }
  | { result: "blocked"; forMs: number; isNew: boolean };

export const PIN_PATTERN = /^\d{4,6}$/;

const isObvious = (pin: string) =>
  /^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin);

class PinService {
  async status(userId: number): Promise<PinStatus> {
    return (await this.look(userId)).status;
  }

  /** The status, and whether the locked chat has already asked for the PIN. */
  async look(userId: number): Promise<{ status: PinStatus; wasAsked: boolean }> {
    const pin = await PayrollChatPin.findOne({ userId }).lean();
    const now = Date.now();
    const wasAsked = Boolean(pin?.askedAt);
    if (!pin?.hash) {
      const isConfirming =
        pin?.candidateHash &&
        pin.candidateAt &&
        now - pin.candidateAt.getTime() < CONFIRM_WITHIN_MS;
      return { status: isConfirming ? "confirming" : "unset", wasAsked };
    }
    if (pin.blockedUntil && pin.blockedUntil.getTime() > now) {
      return { status: "blocked", wasAsked };
    }
    const isOpen = pin.openUntil && pin.openUntil.getTime() > now;
    return { status: isOpen ? "open" : "locked", wasAsked };
  }

  /** Each message or tap keeps the chat open a little longer. */
  touch(userId: number) {
    return PayrollChatPin.updateOne(
      { userId },
      { $set: { openUntil: new Date(Date.now() + OPEN_FOR_MS) } }
    );
  }

  /** First entry of a new PIN. Returns why it was turned down, or null when it was taken. */
  async propose(userId: number, pin: string): Promise<string | null> {
    if (isObvious(pin)) return "That one is too easy to guess. Please pick another.";
    await PayrollChatPin.updateOne(
      { userId },
      {
        $set: {
          candidateHash: await bcrypt.hash(pin, HASH_ROUNDS),
          candidateAt: new Date(),
        },
      },
      { upsert: true }
    );
    return null;
  }

  async confirm(userId: number, pin: string): Promise<boolean> {
    const saved = await PayrollChatPin.findOne({ userId }).lean();
    const matches =
      Boolean(saved?.candidateHash) && (await bcrypt.compare(pin, saved!.candidateHash!));
    await PayrollChatPin.updateOne(
      { userId },
      {
        $set: {
          ...(matches
            ? {
                hash: saved!.candidateHash,
                openUntil: new Date(Date.now() + OPEN_FOR_MS),
                wrongTries: 0,
              }
            : {}),
          candidateHash: null,
          candidateAt: null,
        },
      }
    );
    return matches;
  }

  /** Notes that the locked chat has asked for the PIN, so what follows is an answer to it. */
  markAsked(userId: number) {
    return PayrollChatPin.updateOne(
      { userId, askedAt: null },
      { $set: { askedAt: new Date() } }
    );
  }

  async isPin(userId: number, text: string) {
    const saved = await PayrollChatPin.findOne({ userId }).select("hash").lean();
    return Boolean(saved?.hash) && bcrypt.compare(text, saved!.hash!);
  }

  async blockedForMs(userId: number) {
    const saved = await PayrollChatPin.findOne({ userId }).select("blockedUntil").lean();
    return Math.max(0, (saved?.blockedUntil?.getTime() ?? 0) - Date.now());
  }

  private async open(userId: number): Promise<PinCheck> {
    await PayrollChatPin.updateOne(
      { userId },
      {
        $set: {
          wrongTries: 0,
          blocks: 0,
          askedAt: null,
          openUntil: new Date(Date.now() + OPEN_FOR_MS),
        },
      }
    );
    return { result: "open" };
  }

  private async block(userId: number): Promise<PinCheck> {
    const saved = await PayrollChatPin.findOne({ userId }).lean();
    // Null also matches a record saved before blocks were counted.
    const blocks = saved?.blocks ?? null;
    const forMs = BLOCK_FOR_MS[Math.min(blocks ?? 0, BLOCK_FOR_MS.length - 1)];
    // Only one of several guesses arriving together starts the block.
    const started = await PayrollChatPin.updateOne(
      { userId, blocks, ...notBlocked() },
      {
        $set: { wrongTries: 0, blockedUntil: new Date(Date.now() + forMs) },
        $inc: { blocks: 1 },
      }
    );
    return started.modifiedCount > 0
      ? { result: "blocked", forMs, isNew: true }
      : { result: "blocked", forMs: await this.blockedForMs(userId), isNew: false };
  }

  /**
   * Checks a PIN sent to a locked chat. A try is counted before it is compared, in one
   * database step, so guesses sent in a burst cannot all read the same count.
   */
  async verify(userId: number, pin: string, wasAsked = false): Promise<PinCheck> {
    // When the caller has just seen that the PIN was asked for, this lookup would find nothing.
    const unasked = wasAsked
      ? null
      : await PayrollChatPin.findOneAndUpdate(
          { userId, hash: { $ne: null }, askedAt: null },
          { $set: { askedAt: new Date() } }
        ).lean();
    if (unasked) {
      return (await bcrypt.compare(pin, unasked.hash!))
        ? this.open(userId)
        : { result: "not_a_try" };
    }

    const counted = await PayrollChatPin.findOneAndUpdate(
      {
        userId,
        hash: { $ne: null },
        wrongTries: { $lt: MAX_WRONG_TRIES },
        ...notBlocked(),
      },
      { $inc: { wrongTries: 1 } },
      { new: true }
    ).lean();
    if (!counted) return this.block(userId);

    if (await bcrypt.compare(pin, counted.hash!)) return this.open(userId);
    return counted.wrongTries >= MAX_WRONG_TRIES
      ? this.block(userId)
      : { result: "wrong", triesLeft: MAX_WRONG_TRIES - counted.wrongTries };
  }

  /**
   * Clears forgotten PINs named in TELEGRAM_PIN_RESET ("<telegram id>:<any word>", separated
   * by commas). Each entry works once, so leaving it set does not clear the new PIN too.
   */
  async applyResets(setting: string | undefined) {
    const cleared: number[] = [];
    for (const entry of (setting ?? "").split(",").map((e) => e.trim()).filter(Boolean)) {
      const userId = Number(entry.split(":")[0]);
      if (!Number.isSafeInteger(userId)) continue;
      const key = `pinreset:${entry}`;
      if (await PayrollChatState.findOne({ key }).lean()) continue;
      await PayrollChatPin.deleteOne({ userId });
      await PayrollChatState.create({ key, value: new Date() });
      cleared.push(userId);
    }
    return cleared;
  }
}

const notBlocked = () => ({
  $or: [{ blockedUntil: null }, { blockedUntil: { $lte: new Date() } }],
});

const pinService = new PinService();

export default pinService;
