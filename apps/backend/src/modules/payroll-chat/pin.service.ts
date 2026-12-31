import bcrypt from "bcrypt";
import mongoose from "mongoose";
import { PayrollChatState } from "./payroll-chat.model";

const { Schema, model } = mongoose;

/** How long the chat stays open after the last message or tap. */
const OPEN_FOR_MS = 10 * 60 * 1000;
const CONFIRM_WITHIN_MS = 5 * 60 * 1000;
const MAX_WRONG_TRIES = 5;
const BLOCK_FOR_MS = 15 * 60 * 1000;
const HASH_ROUNDS = 10;

interface IPayrollChatPin {
  userId: number;
  hash?: string | null;
  candidateHash?: string | null;
  candidateAt?: Date | null;
  wrongTries: number;
  blockedUntil?: Date | null;
  openUntil?: Date | null;
}

const pinSchema = new Schema<IPayrollChatPin>(
  {
    userId: { type: Number, required: true, unique: true },
    hash: { type: String, default: null },
    candidateHash: { type: String, default: null },
    candidateAt: { type: Date, default: null },
    wrongTries: { type: Number, default: 0 },
    blockedUntil: { type: Date, default: null },
    openUntil: { type: Date, default: null },
  },
  { timestamps: true }
);

const PayrollChatPin = model<IPayrollChatPin>("PayrollChatPin", pinSchema);

export type PinStatus = "unset" | "confirming" | "blocked" | "locked" | "open";

export const PIN_PATTERN = /^\d{4,6}$/;

const isObvious = (pin: string) =>
  /^(\d)\1+$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin);

class PinService {
  async status(userId: number): Promise<PinStatus> {
    const pin = await PayrollChatPin.findOne({ userId }).lean();
    const now = Date.now();
    if (!pin?.hash) {
      const isConfirming =
        pin?.candidateHash &&
        pin.candidateAt &&
        now - pin.candidateAt.getTime() < CONFIRM_WITHIN_MS;
      return isConfirming ? "confirming" : "unset";
    }
    if (pin.blockedUntil && pin.blockedUntil.getTime() > now) return "blocked";
    return pin.openUntil && pin.openUntil.getTime() > now ? "open" : "locked";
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

  async verify(userId: number, pin: string): Promise<{ ok: boolean; triesLeft: number }> {
    const saved = await PayrollChatPin.findOne({ userId }).lean();
    if (saved?.hash && (await bcrypt.compare(pin, saved.hash))) {
      await PayrollChatPin.updateOne(
        { userId },
        { $set: { wrongTries: 0, openUntil: new Date(Date.now() + OPEN_FOR_MS) } }
      );
      return { ok: true, triesLeft: MAX_WRONG_TRIES };
    }

    const wrongTries = (saved?.wrongTries ?? 0) + 1;
    const isBlocked = wrongTries >= MAX_WRONG_TRIES;
    await PayrollChatPin.updateOne(
      { userId },
      {
        $set: {
          wrongTries: isBlocked ? 0 : wrongTries,
          blockedUntil: isBlocked ? new Date(Date.now() + BLOCK_FOR_MS) : null,
        },
      }
    );
    return { ok: false, triesLeft: isBlocked ? 0 : MAX_WRONG_TRIES - wrongTries };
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

const pinService = new PinService();

export default pinService;
