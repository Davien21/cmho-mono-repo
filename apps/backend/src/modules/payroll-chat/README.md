# Payroll chat

Paying salaries by chatting with a Telegram bot. The person sends a list of who to pay (a photo,
a screenshot, a PDF or typed text), or asks to pay the same as an earlier month. The bot
shows a plan, and money moves only when they tap the Pay button under it.

## Setup

| Variable                    | Purpose                                                           |
| --------------------------- | ----------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`        | The bot's token from BotFather. Without it the chat is off.       |
| `TELEGRAM_ALLOWED_PHONES`   | Phone numbers that may use the chat, separated by commas.         |
| `TELEGRAM_ALLOWED_USER_IDS` | Telegram user ids that may use the chat without sharing a number. |
| `TELEGRAM_WEBHOOK_SECRET`   | Production only: any long random string. Telegram sends it back.  |
| `ANTHROPIC_API_KEY`         | Key for the Claude model that reads lists and runs the chat.      |
| `PAYROLL_CHAT_MODEL`        | Optional Claude model id. Default is `claude-haiku-5-5`.          |

It also needs `BACHS_API_KEY`, which the API already uses. Voice notes are written down with
`GEMINI_API_KEY` (Claude does not take audio); without it the bot asks for typed text.

Someone new is asked to tap "Share my number". Telegram sends the bot their own number, and they
are let in only if it is in `TELEGRAM_ALLOWED_PHONES`. Taking a number off the list locks that
person out again.

Everyone sets a PIN of 4 to 6 digits on first use. The chat locks after ten quiet minutes and
asks for it again; five wrong tries block that person for fifteen minutes. PINs are stored as
bcrypt hashes and the message holding one is deleted from the chat. A PIN guards against someone
picking up an unlocked phone, not against a leaked database: four digits can be tried offline.
To clear a forgotten PIN, set `TELEGRAM_PIN_RESET` to `<telegram id>:<any word>` and restart; each
entry works once.

In production the API registers `/api/v1/webhooks/telegram` with Telegram at start-up. In
development it asks Telegram for messages instead, because Telegram cannot reach a laptop.
**Use a separate test bot in development**: asking for messages removes the bot's webhook, which
would silence a production bot that shares the token.

## How money stays safe

- The model never moves money. Its tools only read and draft. `pay-plan.service.ts` `start` is
  reached only from a button tap, by an allowed user, on a stored plan.
- A plan stores every name, amount and bank account. Paying uses the stored plan, so nothing
  typed after the plan was shown can change what is sent.
- Amounts written as parts ("50 + 50 + 20") are added by the server, not by the model.
- A plan is payable for one hour, and a newer plan in the same chat cancels the older one.
- A double tap pays once: the plan's status change lets a single caller through, and the pay
  run key (`tg-<id>`) makes `payroll.service.ts` resume instead of starting again.
- Paying goes through `payrollService.startPayRun` unchanged, so its checks still apply:
  balance, unfinished payments, salary limits.

## What a plan changes

`payroll.service.ts` pays each employee the salary on their record. So when the plan is paid, an
amount that differs from the record is saved as that employee's salary first, new people are
added as employees, and changed bank details replace the old ones. The plan says so on each line
before the Pay button is tapped.

People added from a list get a placeholder email (`payroll+<id>@cmho.xyz`) when the list has
none, because Bachs needs one to open a staff account.

## Files

| File                      | What it does                                                    |
| ------------------------- | --------------------------------------------------------------- |
| `payroll-chat.bot.ts`     | Telegram messages and buttons, progress and result messages.    |
| `payroll-chat.agent.ts`   | The Claude conversation and its instructions.                   |
| `payroll-chat.tools.ts`   | What the model may call.                                        |
| `pay-plan.service.ts`     | Building, narrowing and starting plans.                         |
| `matching.ts`             | Matching listed names to employees and bank names to banks.     |
| `plan-card.ts`            | The text and buttons of plan, staff and result messages.        |
| `plan-pdf.ts`             | The PDF table sent for plans of more than five people.          |
| `staff-change.service.ts` | Adding, changing and removing staff, applied on a Confirm tap.  |
| `voice.ts`                | Writing down voice notes.                                       |
