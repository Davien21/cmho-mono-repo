import crypto from "crypto";
import axios from "axios";
import { env } from "../config/env";
import logger from "../config/logger";
import { EmailContent } from "./email-templates";

export type MessageChannel = "sms" | "email";

export interface CodeDelivery {
  channel: MessageChannel;
  sentTo: string;
  delivered: boolean;
  // Only set outside production when no provider delivered the message,
  // so the portal can be demonstrated without SMS or email set up.
  demoCode?: string;
}

const emailConfigured = () => !!env.RESEND_API_KEY && !!env.EMAIL_FROM;

// No SMS provider is connected yet. Add one here and return true.
const smsConfigured = () => false;

export const generateCode = () =>
  crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");

export const hashCode = (code: string, salt: string) =>
  crypto.createHash("sha256").update(`${salt}:${code}`).digest("hex");

export const maskPhone = (phone: string) =>
  phone.length <= 4 ? phone : `${"•".repeat(phone.length - 4)}${phone.slice(-4)}`;

export const maskEmail = (email: string) => {
  const [local, domain] = email.split("@");
  return `${local.slice(0, 2)}${"•".repeat(Math.max(local.length - 2, 1))}@${domain}`;
};

class MessagingService {
  canDeliver(channel: MessageChannel) {
    return channel === "email" ? emailConfigured() : smsConfigured();
  }

  async sendEmail(to: string | string[], content: EmailContent) {
    if (!emailConfigured()) return false;

    try {
      await axios.post(
        "https://api.resend.com/emails",
        { from: env.EMAIL_FROM, to, ...content },
        { headers: { Authorization: `Bearer ${env.RESEND_API_KEY}` } }
      );
      return true;
    } catch (error) {
      logger.error(`Email delivery failed: ${(error as Error).message}`);
      return false;
    }
  }

  async sendSms(_to: string, _body: string) {
    return false;
  }

  async sendCode(options: {
    code: string;
    phone?: string;
    email?: string;
    sms: string;
    emailContent?: EmailContent;
  }): Promise<CodeDelivery> {
    const { code, phone, email, sms, emailContent } = options;

    const useSms = !!phone && (smsConfigured() || !email || !emailContent);
    const channel: MessageChannel = useSms ? "sms" : "email";
    const sentTo = useSms ? maskPhone(phone!) : maskEmail(email!);

    const delivered = useSms
      ? await this.sendSms(phone!, sms)
      : await this.sendEmail(email!, emailContent!);

    const delivery: CodeDelivery = { channel, sentTo, delivered };
    if (!delivered && env.NODE_ENV !== "production") delivery.demoCode = code;

    return delivery;
  }
}

export default new MessagingService();
