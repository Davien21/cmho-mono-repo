import axios, { AxiosError } from "axios";
import { env } from "../../config/env";

const API_URL = "https://api.telegram.org";
const LONG_POLL_SECONDS = 25;
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

export type InlineKeyboard = { text: string; callback_data: string }[][];

export interface TelegramUser {
  id: number;
  first_name?: string;
}

export interface TelegramFileRef {
  file_id: string;
  file_size?: number;
  mime_type?: string;
  file_name?: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: { id: number; type: string };
  text?: string;
  caption?: string;
  photo?: TelegramFileRef[];
  document?: TelegramFileRef;
  voice?: TelegramFileRef;
  audio?: TelegramFileRef;
  contact?: { phone_number: string; user_id?: number };
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: {
    id: string;
    from: TelegramUser;
    data?: string;
    message?: TelegramMessage;
  };
}

interface SendOptions {
  html?: boolean;
  buttons?: InlineKeyboard;
  /** Shows one button that sends the person's own phone number to the bot. */
  askForPhone?: string;
  removeKeyboard?: boolean;
}

class TelegramClient {
  get isConfigured() {
    return Boolean(env.TELEGRAM_BOT_TOKEN);
  }

  private async call<T>(
    method: string,
    body: Record<string, unknown> = {},
    timeoutMs = 20_000
  ): Promise<T> {
    try {
      const response = await axios.post<{ result: T }>(
        `${API_URL}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
        body,
        { timeout: timeoutMs }
      );
      return response.data.result;
    } catch (error) {
      // The request URL holds the bot token, so the original error is never passed on.
      const { response, message, code } = error as AxiosError<{ description?: string }>;
      // A connection that never opens can arrive with no message at all.
      const detail = response?.data?.description ?? (message || code || "no connection");
      const failure = new Error(`Telegram ${method} failed: ${detail}`) as Error & {
        status?: number;
      };
      failure.status = response?.status;
      throw failure;
    }
  }

  sendMessage(chatId: number, text: string, options: SendOptions = {}) {
    return this.call<TelegramMessage>("sendMessage", {
      chat_id: chatId,
      text,
      ...(options.html ? { parse_mode: "HTML" } : {}),
      ...(options.buttons
        ? { reply_markup: { inline_keyboard: options.buttons } }
        : {}),
      ...(options.askForPhone
        ? {
            reply_markup: {
              keyboard: [[{ text: options.askForPhone, request_contact: true }]],
              resize_keyboard: true,
              is_persistent: true,
            },
          }
        : {}),
      ...(options.removeKeyboard ? { reply_markup: { remove_keyboard: true } } : {}),
      link_preview_options: { is_disabled: true },
    });
  }

  /** Uploads a file into the chat. The caption and buttons sit under it like a message. */
  sendDocument(
    chatId: number,
    file: { name: string; data: Buffer; mimeType: string },
    caption: string,
    options: SendOptions = {}
  ) {
    const boundary = `----cmho${Date.now().toString(16)}`;
    const field = (name: string, value: string) =>
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const head =
      field("chat_id", String(chatId)) +
      field("caption", caption) +
      (options.html ? field("parse_mode", "HTML") : "") +
      (options.buttons
        ? field("reply_markup", JSON.stringify({ inline_keyboard: options.buttons }))
        : "") +
      `--${boundary}\r\nContent-Disposition: form-data; name="document"; filename="${file.name}"\r\nContent-Type: ${file.mimeType}\r\n\r\n`;
    const body = Buffer.concat([
      Buffer.from(head, "utf8"),
      file.data,
      Buffer.from(`\r\n--${boundary}--\r\n`, "utf8"),
    ]);

    return this.upload<TelegramMessage>("sendDocument", body, boundary);
  }

  private async upload<T>(method: string, body: Buffer, boundary: string): Promise<T> {
    try {
      const response = await axios.post<{ result: T }>(
        `${API_URL}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`,
        body,
        {
          timeout: 60_000,
          headers: { "Content-Type": `multipart/form-data; boundary=${boundary}` },
          maxBodyLength: MAX_FILE_BYTES,
        }
      );
      return response.data.result;
    } catch (error) {
      const response = (error as AxiosError<{ description?: string }>).response;
      const detail = response?.data?.description ?? (error as Error).message;
      throw new Error(`Telegram ${method} failed: ${detail}`);
    }
  }

  async editMessage(
    chatId: number,
    messageId: number,
    text: string,
    options: SendOptions = {}
  ) {
    await this.call("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      ...(options.html ? { parse_mode: "HTML" } : {}),
      reply_markup: { inline_keyboard: options.buttons ?? [] },
    }).catch(ignoreUnchanged);
  }

  async setButtons(chatId: number, messageId: number, buttons: InlineKeyboard = []) {
    await this.call("editMessageReplyMarkup", {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: buttons },
    }).catch(ignoreUnchanged);
  }

  removeButtons(chatId: number, messageId: number) {
    return this.setButtons(chatId, messageId);
  }

  /** Removes a message from the chat, including one the person sent. */
  deleteMessage(chatId: number, messageId: number) {
    return this.call("deleteMessage", {
      chat_id: chatId,
      message_id: messageId,
    }).catch(() => undefined);
  }

  answerCallback(callbackId: string, text?: string) {
    return this.call("answerCallbackQuery", {
      callback_query_id: callbackId,
      ...(text ? { text } : {}),
    }).catch(() => undefined);
  }

  showTyping(chatId: number) {
    return this.call("sendChatAction", {
      chat_id: chatId,
      action: "typing",
    }).catch(() => undefined);
  }

  async download(file: TelegramFileRef): Promise<Buffer> {
    if ((file.file_size ?? 0) > MAX_FILE_BYTES) {
      throw new Error("That file is too large. Send one under 15 MB.");
    }

    const { file_path } = await this.call<{ file_path: string }>("getFile", {
      file_id: file.file_id,
    });
    try {
      const response = await axios.get<ArrayBuffer>(
        `${API_URL}/file/bot${env.TELEGRAM_BOT_TOKEN}/${file_path}`,
        { responseType: "arraybuffer", timeout: 30_000 }
      );
      return Buffer.from(response.data);
    } catch {
      throw new Error("Could not download that file from Telegram");
    }
  }

  getUpdates(offset: number) {
    return this.call<TelegramUpdate[]>(
      "getUpdates",
      {
        offset,
        timeout: LONG_POLL_SECONDS,
        allowed_updates: ["message", "callback_query"],
      },
      (LONG_POLL_SECONDS + 10) * 1000
    );
  }

  setWebhook(url: string, secret: string) {
    return this.call("setWebhook", {
      url,
      secret_token: secret,
      allowed_updates: ["message", "callback_query"],
    });
  }

  /** The menu of commands Telegram shows next to the message box. */
  setCommands(commands: { command: string; description: string }[]) {
    return this.call("setMyCommands", { commands });
  }

  deleteWebhook() {
    return this.call("deleteWebhook");
  }
}

const ignoreUnchanged = (error: Error) => {
  if (!/message is not modified|message to edit not found/.test(error.message)) {
    throw error;
  }
};

const telegramClient = new TelegramClient();

export default telegramClient;
