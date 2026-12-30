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
      const response = (error as AxiosError<{ description?: string }>).response;
      const detail = response?.data?.description ?? (error as Error).message;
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
      link_preview_options: { is_disabled: true },
    });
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

  async removeButtons(chatId: number, messageId: number) {
    await this.call("editMessageReplyMarkup", {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] },
    }).catch(ignoreUnchanged);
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
