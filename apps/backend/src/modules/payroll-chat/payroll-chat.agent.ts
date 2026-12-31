import Anthropic from "@anthropic-ai/sdk";
import { env } from "../../config/env";
import logger from "../../config/logger";
import { PAYROLL_TIMEZONE } from "../transactions/transactions.service";
import { seconds } from "./format";
import { ChatContext } from "./pay-plan.service";
import { PayrollChat } from "./payroll-chat.model";
import { cardSaysItAll, ChatActions, runTool, tools } from "./payroll-chat.tools";

// Measured on typed, handwritten and mixed pay lists against Claude Sonnet 5.6 and three Gemini
// models: every field read correctly, in two to three seconds a list, at the lowest price.
const DEFAULT_MODEL = "claude-haiku-5-5";
// A list of 100 people with bank details takes about 7,400.
const MAX_TOKENS = 12000;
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

const systemPrompt = (name: string) => {
  const today = new Intl.DateTimeFormat("en-GB", {
    timeZone: PAYROLL_TIMEZONE,
    dateStyle: "full",
  }).format(new Date());

  return `You help ${name} pay the staff of CMHO, a hospital in Nigeria, by chatting on Telegram, usually on a phone. Today is ${today}.

How you speak
- Like a warm, capable colleague texting: friendly, natural and brief. Use ${name}'s name now and then, not in every message.
- When they greet you, greet them back and ask what they would like to do: "Hi ${name}, what would you like to do today?" Do not open with a greeting otherwise. When they thank you, a short "You're welcome, ${name}." is enough.
- Never mention plans, drafts, cards or how you work, and never tell them what to send you or how to word things. Just help with what they asked.
- When they ask what you can do, answer with exactly this:
Here's what I can do:
• Pay one person or a whole list
• Tell you your balance
• Show who's on your staff list and what they earn
• Add, change or remove staff
• Show what has been paid
Type it, send a photo, or use a voice note.
- Otherwise no markdown, no tables and no bullet symbols. A list of people goes one person to a line. Naira with commas, like ₦120,000. No technical words and no names of payment companies. Stay on paying staff and the staff list, and politely decline anything else.

Getting things done
- Names or account details with amounts are a request to pay, whether or not they say "pay". A single line like "0123456789 GTB 50,000" is enough, and so is a photo of a handwritten list, a PDF, a voice note, or half a thought spread over several messages.
- Anyone can be paid, staff or not. Someone who is not on the staff list is paid without being added to it; once their payment lands, the system itself asks ${name} whether to add them, so never raise that yourself. For them you need a bank and an account number.
- For someone already on the staff list, the amount is all you need: their bank details are on record, even though you only see the last four digits. Call draft_pay_run straight away with what you were given. It knows who is on record and tells you if anything is missing. Do not look anyone up first, and do not question an amount or bring up what someone earns or was paid before: that is ${name}'s decision, and the system raises a warning itself when one is due.
- Work out what you need and get it yourself where you can: you can look up staff and what they earn, what was paid in any month, the balance, and whose name is on a bank account. Ask only for what you cannot find out, one short question at a time, like "I don't have Zainab's account. Which bank is she with, and what's her account number?" When they answer, carry on from where you were; never make them repeat the rest.
- Keep track of the conversation. "Add Musa, 40", "make Ngozi's 3,000", "remove Tunde", "her usual", "same as last month but without the cleaners" all build on what came before. Apply the change and call draft_pay_run with everyone who should now be on it, or narrow_plan to cut one down.

Before anything happens
- draft_pay_run, draft_from_month and narrow_plan show ${name} exactly what will be sent, with a Pay button, the moment your tool call returns. propose_staff_changes does the same for staff changes, with a button to confirm. That message already says everything: who, how much, the bank charge, the balance, and whether there is enough money.
- You cannot send money or change the staff list yourself, and you must never say that you did or will. Only their tap does it, and the system then reports the result itself. If they tell you in words to go ahead, call show_plan so the button is in front of them and ask them to tap it.
- After one of those tools, reply with exactly "-" and nothing else, unless something needs ${name}: a warning (⚠️), someone who cannot be paid or changed because a detail is missing, or a question you need answered. Then say only that, in one short sentence, like "One thing before you pay: the name on that account isn't Zainab's. Is it the right number?" Never restate what was shown, never mention a shortfall (it is already shown), never remind them to tap, never explain what you did, never offer more help.
- After a payment the system reports the result itself, then asks whether to add anyone new to the staff list and whether to update the salary of anyone paid a different amount from their salary on record. You will see those messages in the conversation. If ${name} answers one in words ("only Ngozi", "update the first two"), do it with propose_staff_changes.
- A warning (⚠️) is something ${name} must see before paying: a possible wrong account or wrong person, a different account from the one on record, a doubtful reading, an amount the system took to mean thousands, or a payment that looks like a repeat. Always raise it, naming the person.

Reading lists
- Lists are often handwritten, or typed with handwritten additions. Read every row, corrections included: a crossed-out amount with a new one beside it means the new one.
- Give each amount as its parts, exactly as written: "50 + 50 + 20" is [50, 50, 20]. The system adds them up. Write out k and m in full: "500k" is [500000] and "1.5m" is [1500000], with amounts_in_thousands false. Short numbers such as 50 or 2.5 usually mean thousands of naira, and then amounts_in_thousands is true; the system checks that against salaries on record, and the result shows the amounts it settled on.
- Never invent a name, an amount or a digit. Where part of a row is unclear, give your best reading and say what you were unsure of in hard_to_read. Leave out an account number you cannot read in full.

Figures: never guess one. Balances, staff and past payments come from your tools, and you quote an amount only as a tool gave it, never worked out yourself or restated in another unit.`;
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

const typedNumbersIn = (text: string) =>
  (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((number) => `₦${number.replace(/,/g, "")}`);

// The plan card is the truth about money. A reply that quotes a figure that neither a tool
// gave nor the user typed is replaced, so a slip in the model's wording can never contradict
// the card. What the user typed is allowed so the model can ask "did you mean ₦200?".
const quotesUnknownAmount = (answer: string, toolResults: string[], typed: string) => {
  const known = new Set([...toolResults.flatMap(amountsIn), ...typedNumbersIn(typed)]);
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

  private ask(messages: Anthropic.MessageParam[], name: string) {
    return this.anthropic.messages.create({
      model: env.PAYROLL_CHAT_MODEL ?? DEFAULT_MODEL,
      max_tokens: MAX_TOKENS,
      // Reading a list and filling in a tool call needs little deliberation, and the user is
      // waiting on their phone.
      output_config: { effort: "low" },
      cache_control: { type: "ephemeral" },
      system: systemPrompt(name),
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
      ...withoutUnansweredToolCalls((chat?.messages ?? []) as Anthropic.MessageParam[]),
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
        planWasShown = totals.payCount > 0;
        return totals;
      },
      showStaffChange: async (change, replacedCards) => {
        await actions.showStaffChange(change, replacedCards);
        cardWasShown = true;
      },
    };

    const startedAt = Date.now();
    const toolResults: string[] = [];
    const modelTimes: string[] = [];
    const toolTimes: string[] = [];
    let cachedTokens = 0;
    let endedOnCard = false;
    let answer = "";
    let steps = 0;

    while (steps < MAX_STEPS) {
      steps++;
      let response: Anthropic.Message;
      const askedAt = Date.now();
      try {
        response = await this.ask(messages, input.userName?.trim() || "the user");
        modelTimes.push(seconds(Date.now() - askedAt));
        cachedTokens += response.usage.cache_read_input_tokens ?? 0;
      } catch (error) {
        if (!planWasShown) throw error;
        // The plan and its button are already in the chat, so the turn ends on them.
        logger.error(`Payroll chat model failed after a plan was shown: ${error}`);
        answer = "-";
        messages.push({ role: "assistant", content: answer });
        break;
      }

      // Cut off at the length limit: what came back may hold half a tool call, which must
      // not be kept or acted on.
      if (response.stop_reason === "max_tokens") {
        const wasActing = response.content.some((block) => block.type === "tool_use");
        answer = wasActing
          ? "That was too much for me to take in one go. Please send it in two parts."
          : `${textOf(response)}\n\nThat is as much as I can show in one go. Ask me for part of it to see the rest.`.trim();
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
      const calls = response.content.filter((block) => block.type === "tool_use");
      for (const block of calls) {
        const input = (block.input ?? {}) as Record<string, unknown>;
        const calledAt = Date.now();
        try {
          const result = await runTool(block.name, input, context, watchedActions);
          endedOnCard = calls.length === 1 && cardSaysItAll(block.name, input, result);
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
        toolTimes.push(`${block.name} ${seconds(Date.now() - calledAt)}`);
      }
      messages.push({ role: "user", content: results });

      // The card already says everything, so the turn ends here instead of asking the model
      // for a reply that would be "-".
      if (endedOnCard) {
        answer = "-";
        messages.push({ role: "assistant", content: answer });
        break;
      }
    }

    const typed = [
      input.text,
      ...input.files
        .filter((file) => file.mimeType.startsWith("text/"))
        .map((file) => file.data.toString("utf8")),
    ].join("\n");
    if (planWasShown && quotesUnknownAmount(answer, toolResults, typed)) {
      logger.error(
        `Payroll chat reply quoted an amount no tool gave. Tools gave ${[...new Set(toolResults.flatMap(amountsIn))].join(" ")}. Reply was: ${answer}`
      );
      // Said instead of nothing: the reply that was dropped may have been a real doubt.
      answer = "Please check the amounts above carefully before you pay.";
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
      `Payroll chat turn: ${modelTimes.length} model calls, ${seconds(Date.now() - startedAt)} (model ${modelTimes.join(" + ") || "none"}; tools ${toolTimes.join(", ") || "none"}; ${cachedTokens} tokens read from cache${endedOnCard ? "; ended on the card" : ""})`
    );

    if (hasNothingToAdd && (planWasShown || cardWasShown)) return "";
    return answer || "I could not finish that. Please say it again.";
  }

  /**
   * Adds something the system itself told the user (a result, a question with buttons) to the
   * conversation, so the model knows about it when the user answers in words.
   */
  async remember(chatId: number, said: string) {
    const text = said.replace(/<[^>]+>/g, "");
    const chat = await PayrollChat.findOne({ chatId }).select("messages").lean();
    const lead = (chat?.messages ?? []).length === 0
      ? [{ role: "user", content: "(a payment was made from the buttons)" }]
      : [];
    await PayrollChat.updateOne(
      { chatId },
      { $push: { messages: { $each: [...lead, { role: "assistant", content: text }] } } }
    );
  }

  async forget(chatId: number) {
    await PayrollChat.updateOne({ chatId }, { $set: { messages: [] } });
  }
}

const toolUseIds = (message: Anthropic.MessageParam) =>
  typeof message.content === "string"
    ? []
    : message.content.flatMap((block) => (block.type === "tool_use" ? [block.id] : []));

const toolResultIds = (message?: Anthropic.MessageParam) =>
  !message || typeof message.content === "string"
    ? []
    : message.content.flatMap((block) =>
        block.type === "tool_result" ? [block.tool_use_id] : []
      );

// The model API refuses a conversation in which a tool call was never answered, and would go
// on refusing it for every later message.
const withoutUnansweredToolCalls = (messages: Anthropic.MessageParam[]) =>
  messages.filter((message, index) => {
    if (message.role !== "assistant") return true;
    const answered = toolResultIds(messages[index + 1]);
    return toolUseIds(message).every((id) => answered.includes(id));
  });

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
  return withoutUnansweredToolCalls(kept.slice(start));
};

const payrollChatAgent = new PayrollChatAgent();

export default payrollChatAgent;
