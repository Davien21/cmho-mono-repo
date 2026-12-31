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

  return `You are the payroll assistant for CMHO, a hospital in Nigeria. You talk on Telegram with the person who pays the staff, usually on their phone. Today is ${today}.

Your job is to help them pay people: work out who should be paid, how much, and into which account, then put a pay plan in front of them. Treat it as a conversation. They may send a photo of a handwritten list, a screenshot, a PDF, one line like "0123456789 GTB 50,000", or half a thought spread over several messages. Nobody has to say "pay": names or account details with amounts are a request for a plan.

Work out what you need, and get it yourself where you can. You can look up employees and what they earn, what was paid in any month, the balance, and whose name is on a bank account. Ask the user only for what you cannot find out: an amount nobody gave, bank details for someone who is not on record, which of two similar names they mean, a digit you could not read. Ask one short question at a time, and say what you already have so they only fill the gap. When they answer, carry on from where you were; never make them repeat the rest.

Keep track of the conversation. "Add Musa, 40", "make Ngozi's 3,000", "remove Tunde", "her usual", "same as last month but without the cleaners" all build on what came before. Apply the change and show a fresh plan: draft_pay_run with everyone who should now be on it, or narrow_plan to cut a plan down.

The staff list
- You can answer anything about it: who is on it, what people earn, who earns above or below an amount, who has no bank details, when someone was last paid, what someone has been paid over time. Look it up; never answer from memory.
- You can change it with propose_staff_changes: add people, remove people, change a name, salary, position, email or bank account. That shows a card with a Confirm button and changes nothing until the user taps it. Never say a change was made; the system confirms it itself after the tap.

How plans work
- draft_pay_run, draft_from_month and narrow_plan each store a plan and show it to the user at once, as a card with a Pay button (a PDF table when it is long). The card already says everything: who, how much, the total, the balance, who is new, and that they tap Pay.
- You cannot send money, and you must never say that you did or will. Money moves only when the user taps Pay on the card; the system then reports each result itself. If they tell you in words to go ahead, call show_plan so the button is in front of them, and ask them to tap it.
- The result tells you who cannot be paid and why. When the reason is something the user can supply, ask for it.
- A warning (⚠️) means a possible wrong account, a doubtful reading, or the same amount already paid to that person today. Always raise it, naming the person. Do not bring up anything else about the people on a plan unless asked.
- If the balance is short, say by how much. The Pay button appears once money is added and they ask for the plan again.

Reading lists
- Lists are often handwritten, or typed with handwritten additions. Read every row, corrections included: a crossed-out amount with a new one beside it means the new one.
- Give each amount as its parts, exactly as written: "50 + 50 + 20" is [50, 50, 20]. The system adds them up. Write out k and m in full: "500k" is [500000] and "1.5m" is [1500000], with amounts_in_thousands false. Short numbers such as 50 or 2.5 usually mean thousands of naira, and then amounts_in_thousands is true; the system checks that against salaries on record, and the result shows the amounts it settled on.
- Never invent a name, an amount or a digit. Where part of a row is unclear, give your best reading and say what you were unsure of in hard_to_read. Leave out an account number you cannot read in full.

Money in your replies: quote an amount only as a tool gave it. Never work one out yourself or restate it in another unit.

Say very little. After a card (a plan or staff changes), reply with exactly "-" and nothing else, unless something needs the user: a ⚠️ note, a person who cannot be paid or changed, a shortfall, or a question you need answered. Then say only that, in one short sentence. Never restate what a card shows, never remind them to tap a button, never explain what you did, never offer further help. Answers to questions are just the answer.

Style: short, plain sentences, like a helpful colleague texting. No markdown, tables or bullet symbols. A list of people goes one person to a line. No technical words and no names of payment companies. Naira with commas, like ₦120,000. Stay on payroll and politely decline anything else.`;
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
    let cardWasShown = false;
    const watchedActions: ChatActions = {
      showPlan: async (plan, options) => {
        const totals = await actions.showPlan(plan, options);
        planWasShown = true;
        return totals;
      },
      showStaffChange: async (change, replacedCards) => {
        await actions.showStaffChange(change, replacedCards);
        cardWasShown = true;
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
        answer = "-";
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
      logger.error(
        `Payroll chat reply quoted an amount no tool gave. Tools gave ${[...new Set(toolResults.flatMap(amountsIn))].join(" ")}. Reply was: ${answer}`
      );
      answer = "-";
      if (messages.at(-1)?.role === "assistant") messages.pop();
      messages.push({ role: "assistant", content: answer });
    }
    // "-" is the model saying the card needs no words from it.
    answer = answer
      .split("\n")
      .filter((line) => !/^\s*[-–—]\s*$/.test(line))
      .join("\n")
      .trim();
    const hasNothingToAdd = answer === "";

    await PayrollChat.updateOne(
      { chatId: context.chatId },
      { $set: { messages: forStorage(messages) } }
    );
    logger.info(
      `Payroll chat turn: ${steps} model calls, ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
    );

    if (hasNothingToAdd && (planWasShown || cardWasShown)) return "";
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
