import crypto from "crypto";
import { IncomingHttpHeaders } from "http";
import { env } from "../../config/env";
import logger from "../../config/logger";
import { BadRequestError, InternalServerError } from "../../config/errors";
import {
  BachsPayoutEventData,
  BachsPayoutStatus,
  BachsWebhookEvent,
} from "../../lib/bachs.types";
import payrollService from "../transfers/payroll.service";

const SIGNATURE_TOLERANCE_SECONDS = 300;
const HEX_SHA256 = /^[a-f0-9]{64}$/i;

const PAYOUT_EVENT_STATUS: Record<string, BachsPayoutStatus> = {
  "payout.paid": "completed",
  "payout.failed": "failed",
};

const singleHeader = (headers: IncomingHttpHeaders, name: string) => {
  const value = headers[name];
  return typeof value === "string" ? value : undefined;
};

const readSignature = (headers: IncomingHttpHeaders) => {
  const v2 = singleHeader(headers, "x-bachs-signature-v2");
  if (v2 === undefined) {
    const legacy = singleHeader(headers, "x-bachs-signature");
    return {
      timestamp: singleHeader(headers, "x-bachs-timestamp"),
      signatures: legacy ? [legacy] : [],
    };
  }

  const parts = v2.split(",").map((part) => part.trim());
  const timestamps = parts.filter((part) => part.startsWith("t="));
  return {
    timestamp: timestamps.length === 1 ? timestamps[0].slice(2) : undefined,
    // Several v1 values are sent while a signing secret is being rotated.
    signatures: parts
      .filter((part) => part.startsWith("v1="))
      .map((part) => part.slice(3)),
  };
};

class WebhooksService {
  /**
   * Checks the Bachs signature over the exact bytes received and returns the event.
   * The body must be the raw buffer: re-serialised JSON no longer matches the signature.
   */
  verifyBachsEvent(
    rawBody: unknown,
    headers: IncomingHttpHeaders
  ): BachsWebhookEvent {
    const secret = env.BACHS_WEBHOOK_SECRET;
    if (!secret) {
      throw new InternalServerError("BACHS_WEBHOOK_SECRET is not set", 503);
    }

    if (!Buffer.isBuffer(rawBody)) {
      throw new BadRequestError("Invalid webhook payload");
    }

    const { timestamp, signatures } = readSignature(headers);
    if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) {
      throw new BadRequestError("Missing webhook signature");
    }

    const ageSeconds = Math.abs(Date.now() / 1000 - Number(timestamp));
    if (ageSeconds > SIGNATURE_TOLERANCE_SECONDS) {
      throw new BadRequestError("Webhook timestamp is too old");
    }

    const expected = crypto
      .createHmac("sha256", secret)
      .update(`${timestamp}.`, "utf8")
      .update(rawBody)
      .digest();
    const isValid = signatures.some(
      (signature) =>
        HEX_SHA256.test(signature) &&
        crypto.timingSafeEqual(expected, Buffer.from(signature, "hex"))
    );
    if (!isValid) throw new BadRequestError("Invalid webhook signature");

    try {
      const event = JSON.parse(rawBody.toString("utf8")) as BachsWebhookEvent;
      if (typeof event?.type !== "string" || typeof event?.data !== "object") {
        throw new Error("not an event");
      }
      return event;
    } catch {
      throw new BadRequestError("Invalid webhook payload");
    }
  }

  /** Returns what was done with the event, for the response and the logs. */
  async processBachsEvent(event: BachsWebhookEvent): Promise<string> {
    const status = PAYOUT_EVENT_STATUS[event.type];
    if (!status) return "ignored";

    const data = event.data as BachsPayoutEventData;
    if (!data.withdrawal_id || !data.reference) return "ignored";

    const transaction = await payrollService.applyPayoutState(
      {
        id: data.withdrawal_id,
        reference: data.reference,
        status,
        failure_reason: data.error ?? null,
        session_id: data.session_id ?? null,
      },
      "webhook"
    );

    // No match is normal: a duplicate delivery, a payout already settled by the status
    // check, or a payout that was not made by this app.
    if (!transaction) {
      logger.info(`Bachs ${event.type} ${data.reference} matched no pending payment`);
      return "no_pending_payment";
    }

    return transaction.status;
  }
}

const webhooksService = new WebhooksService();
export default webhooksService;
