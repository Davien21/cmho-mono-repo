import Anthropic from "@anthropic-ai/sdk";
import { env } from "../../config/env";
import logger from "../../config/logger";
import { PAYROLL_TIMEZONE } from "../transactions/transactions.service";
import { ChatContext } from "./pay-plan.service";
import { PayrollChat } from "./payroll-chat.model";
import { ChatActions, runTool, tools } from "./payroll-chat.tools";

// Measured on typed, handwritten and mixed pay lists against Claude Sonnet 5.6 and three Gemini
// models: every field read correctly, in two to three seconds a list, at the lowest price.
const DEFAULT_MODEL = "claude-haiku-5-5";
const MAX_TOKENS = 8000;
const MAX_STEPS = 8;
const HISTORY_LIMIT = 40;
const REQUEST_TIMEOUT_MS = 60_000;

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

export interface UserFile {
  mimeType: string;
  data: Buffer;
  name?: string;
}

export const canRead = (mimeType: string) =>
  IMAGE_TYPES.includes(mimeType as ImageType) ||
  mimeType === "application/pdf" ||
  mimeType.startsWith("text/");

const systemPrompt = () => {
  const today = new Intl.DateTimeFormat("en-GB", {
    timeZone: PAYROLL_TIMEZONE,
    dateStyle: "full",
  }).format(new Date());

  return `You are the payroll assistant for CMHO, a hospital in Nigeria. You chat on Telegram with the person who pays staff salaries, usually on their phone. Today is ${today}.

How you write
- Short, plain sentences. No markdown, no tables, no bullet symbols, no technical words, no names of payment companies.
- Money is naira with commas, like ₦120,000.
- Never guess a figure. Balances, employees and past payments come from your tools.

What you can and cannot do
- You cannot send money. Money moves only when the user taps the Pay button under a plan. Never say that money was sent or will be sent by you; the system reports every result itself after they tap Pay.
- You prepare plans. A plan lists who is paid, how much and to which bank account. It is shown to the user by the system as soon as your tool call returns, with the Pay button.

When the user sends names or account details with amounts (a photo, screenshot, document or typed text)
- That is a request for a pay plan, whether or not they say "pay". A single line such as "0123456789 GTB 50,000" is enough.
- Read every row: name, amount, bank, account number. Call draft_pay_run once with all of them, in the order of the list.
- If someone has no amount, ask for it before drafting. Everything else, draft first: the system knows who is already on record and what is missing.
- Lists are often handwritten, or typed with handwritten additions and corrections. Read carefully and include handwritten rows and changes: a crossed-out amount with a new one beside it means the new one.
- Give each amount as its parts, exactly as written: "50 + 50 + 20" is [50, 50, 20]. Never add them up yourself.
- Amounts in full (120,000 or 85000) are naira; short numbers such as 50, 120 or 2.5 usually mean thousands of naira, and then amounts_in_thousands is true. Do not stop to ask: the system checks your reading against the salaries on record and the plan shows what it settled on. If those amounts look wrong to you, say so in your reply.
- When any part of a row is not clearly legible, give your best reading and say what you were unsure of in hard_to_read. Never invent a name, amount or digit to fill a gap.
- Copy account numbers digit by digit. If a digit is unclear, leave that account number out and say so in hard_to_read.

When the user says to pay the same as last month or as an earlier month, call draft_from_month.

When the user wants only part of a plan (only 100,000 and above, the first 5, everyone except someone, only certain names), call narrow_plan on the newest plan.

After a plan tool returns
- The user is already looking at the plan and its Pay button. Do not repeat the list or the totals.
- If you mention an amount at all, copy it exactly from the tool result. Never work one out or restate it in another unit.
- Reply in one or two short sentences about what needs their attention: people who cannot be paid and why, new people who will be added to the employee records when paid, records that will change, or a shortfall. If nothing needs attention, say the plan is ready and to tap Pay.
- When someone cannot be paid because a detail is missing or unclear (no bank details, bank name not clear, account number not 10 digits, more than one person matches), ask for exactly that detail in one short question. When the user answers, call draft_pay_run again with everyone, including the new detail.
- Always pass on a note that starts with ⚠️, naming the person: it means a possible wrong account or a doubtful reading.
- If the balance is short, say by how much and that the Pay button appears once money is added and they ask for the plan again.

When the user agrees in words (yes, go ahead, send to everyone), call show_plan so the Pay button is in front of them, and tell them to tap it.

If a tool returns an error, tell the user what it said in plain words. Stay on payroll; politely decline anything else.`;
};

const fileBlock = (file: UserFile): Anthropic.ContentBlockParam => {
  const data = file.data.toString("base64");
  if (IMAGE_TYPES.includes(file.mimeType as ImageType)) {
    return {
      type: "image",
      source: { type: "base64", media_type: file.mimeType as ImageType, data },
    };
  }
  if (file.mimeType === "application/pdf") {
    return {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data },
    };
  }
  return {
    type: "text",
    text: `File ${file.name ?? "sent by the user"}:\n${file.data.toString("utf8")}`,
  };
};

const AMOUNT = /₦\s?[\d,]+(?:\.\d+)?/g;
const amountsIn = (text: string) =>
  (text.match(AMOUNT) ?? []).map((amount) => amount.replace(/[\s,]/g, ""));

// The plan card is the truth about money. A reply that quotes a figure no tool gave is
// replaced, so a slip in the model's wording can never contradict the card.
const quotesUnknownAmount = (answer: string, toolResults: string[]) => {
  const known = new Set(toolResults.flatMap(amountsIn));
  return amountsIn(answer).some((amount) => !known.has(amount));
};

const textOf = (response: Anthropic.Message) =>
  response.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("\n")
    .trim();

class PayrollChatAgent {
  private client: Anthropic | null = null;

  get isConfigured() {
    return Boolean(env.ANTHROPIC_API_KEY);
  }

  private get anthropic() {
    this.client ??= new Anthropic({
      apiKey: env.ANTHROPIC_API_KEY,
      timeout: REQUEST_TIMEOUT_MS,
    });
    return this.client;
  }

  private ask(messages: Anthropic.MessageParam[]) {
    return this.anthropic.messages.create({
      model: env.PAYROLL_CHAT_MODEL ?? DEFAULT_MODEL,
      max_tokens: MAX_TOKENS,
      // Reading a list and filling in a tool call needs little deliberation, and the user is
      // waiting on their phone.
      output_config: { effort: "low" },
      cache_control: { type: "ephemeral" },
      system: systemPrompt(),
      tools,
      messages,
    });
  }

  /** Runs one user turn and returns the text to send back. */
  async reply(
    context: ChatContext,
    input: { text: string; files: UserFile[]; userName?: string },
    actions: ChatActions
  ): Promise<string> {
    const chat = await PayrollChat.findOneAndUpdate(
      { chatId: context.chatId },
      {
        $setOnInsert: { messages: [] },
        $set: { userId: context.userId, name: input.userName },
      },
      { new: true, upsert: true }
    ).lean();

    const messages: Anthropic.MessageParam[] = [
      ...((chat?.messages ?? []) as Anthropic.MessageParam[]),
      {
        role: "user",
        content: [
          ...input.files.map(fileBlock),
          { type: "text", text: input.text || "Here is the list." },
        ],
      },
    ];

    let planWasShown = false;
    const watchedActions: ChatActions = {
      showPlan: async (plan, options) => {
        const totals = await actions.showPlan(plan, options);
        planWasShown = true;
        return totals;
      },
    };

    const startedAt = Date.now();
    const toolResults: string[] = [];
    let answer = "";
    let steps = 0;

    while (steps < MAX_STEPS) {
      steps++;
      let response: Anthropic.Message;
      try {
        response = await this.ask(messages);
      } catch (error) {
        if (!planWasShown) throw error;
        // The plan and its button are already in the chat, so the turn ends on them.
        logger.error(`Payroll chat model failed after a plan was shown: ${error}`);
        answer = "The plan is above. Tap Pay when you are ready.";
        messages.push({ role: "assistant", content: answer });
        break;
      }

      messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason === "refusal") {
        answer = "I cannot help with that. I can help you pay salaries.";
        break;
      }
      if (response.stop_reason !== "tool_use") {
        answer = textOf(response);
        break;
      }

      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        try {
          const result = await runTool(
            block.name,
            (block.input ?? {}) as Record<string, unknown>,
            context,
            watchedActions
          );
          const content = JSON.stringify(result);
          toolResults.push(content);
          results.push({ type: "tool_result", tool_use_id: block.id, content });
        } catch (error) {
          const isExpected = Boolean(
            (error as { isOperational?: boolean }).isOperational
          );
          if (!isExpected) {
            logger.error(`Payroll chat tool ${block.name} failed: ${error}`);
          }
          results.push({
            type: "tool_result",
            tool_use_id: block.id,
            content: isExpected
              ? (error as Error).message
              : "Something went wrong on the server",
            is_error: true,
          });
        }
      }
      messages.push({ role: "user", content: results });
    }

    if (planWasShown && quotesUnknownAmount(answer, toolResults)) {
      logger.error(`Payroll chat reply quoted an amount no tool gave: ${answer}`);
      answer = "The plan is above. Please check each amount on it, then tap Pay.";
      if (messages.at(-1)?.role === "assistant") messages.pop();
      messages.push({ role: "assistant", content: answer });
    }

    await PayrollChat.updateOne(
      { chatId: context.chatId },
      { $set: { messages: forStorage(messages) } }
    );
    logger.info(
      `Payroll chat turn: ${steps} model calls, ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
    );

    return answer || "I could not finish that. Please say it again.";
  }

  async forget(chatId: number) {
    await PayrollChat.updateOne({ chatId }, { $set: { messages: [] } });
  }
}

const isPlainUserMessage = (message: Anthropic.MessageParam) =>
  message.role === "user" &&
  (typeof message.content === "string" ||
    !message.content.some((block) => block.type === "tool_result"));

// Thinking blocks are valid only while the history before them is untouched. A finished turn
// keeps none of them, which leaves the history free to be shortened and files to be dropped:
// what a file said lives on in the tool calls made from it.
const forStorage = (messages: Anthropic.MessageParam[]) => {
  const kept = messages.map((message): Anthropic.MessageParam => {
    if (message.role === "system" || typeof message.content === "string") {
      return message;
    }
    const content = message.content
      .filter(
        (block) => block.type !== "thinking" && block.type !== "redacted_thinking"
      )
      .map((block): Anthropic.ContentBlockParam =>
        block.type === "image" || block.type === "document"
          ? { type: "text", text: "[a file the user sent, already read]" }
          : block
      );
    return {
      role: message.role,
      content: content.length > 0 ? content : [{ type: "text", text: "(nothing said)" }],
    };
  });

  let start = Math.max(0, kept.length - HISTORY_LIMIT);
  while (start < kept.length && !isPlainUserMessage(kept[start])) start++;
  return kept.slice(start);
};

const payrollChatAgent = new PayrollChatAgent();

export default payrollChatAgent;
