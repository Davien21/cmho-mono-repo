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

Everyone sets a PIN of 4 to 6 digits on first use. The chat locks after fifteen quiet minutes and
asks for it again; five wrong tries block that person for fifteen minutes, then an hour, then a
day, until the right PIN is entered. Tries are counted in the database before the PIN is
compared, so a burst of guesses cannot share one count. The people in
`TELEGRAM_ALLOWED_USER_IDS` are told when someone is locked out, when someone is let in by phone
number, and when someone else starts a payment. PINs are stored as
bcrypt hashes and the message holding one is deleted from the chat. A PIN guards against someone
picking up an unlocked phone, not against a leaked database: four digits can be tried offline.
To clear a forgotten PIN, set `TELEGRAM_PIN_RESET` to `<telegram id>:<any word>` and restart; each
entry works once.

In production the API registers `/api/v1/webhooks/telegram` with Telegram at start-up. In
development it asks Telegram for messages instead, because Telegram cannot reach a laptop.
**Use a separate test bot in development**: asking for messages removes the bot's webhook, which
would silence a production bot that shares the token.

## Messages and restarts

A message is saved (`PayrollChatInbox`) before Telegram is told it arrived, and removed once it
has been answered. A server that starts finds what the one before it left: a message still being
gathered, held for a PIN or half answered is picked up and answered, and one more than fifteen
minutes old gets "please send it again" instead. If a message cannot be saved, the webhook
answers 500 and Telegram sends it again. Button taps are not saved: each is answered at once and
is safe to tap again. Nothing that looks like a PIN is ever saved.

## How money stays safe

- The model never moves money. Its tools only read and draft. `pay-plan.service.ts` `start` is
  reached only from a button tap, by an allowed user, on a stored plan.
- A plan stores every name, amount and bank account. The pay run is given the plan's amounts
  (`startPayRun`'s `amountsKobo`), so the salary on record is never touched and cannot change
  what is paid. If someone's bank details on record change after the plan was shown, Pay
  refuses and asks for the plan again.
- Amounts written as parts ("50 + 50 + 20") are added by the server, not by the model.
- A plan is payable for one hour, and a newer plan in the same chat cancels the older one.
- A double tap pays once: the plan's status change lets a single caller through, and the pay
  run key (`tg-<id>`) makes `payroll.service.ts` resume instead of starting again.
- Paying goes through `payrollService.startPayRun` unchanged, so its checks still apply:
  balance, unfinished payments, salary limits.

## What paying changes

Paying never changes a salary: the amount on the plan travels with the pay run. After the
payment lands the bot asks whether to update the salary of anyone paid a different amount.

Someone who is not on the staff list is paid through a record marked `isPayee`, which staff lists
and totals leave out. When their payment lands the bot asks whether to add them to the staff
list. A different bank account for someone on record replaces the one on record, with a warning
on the card. People paid from a list get a placeholder email (`payroll+<id>@cmho.xyz`) when none
is given, because Bachs needs one to open an account.

## The daily limit

No more than `DAILY_LIMIT_KOBO` (₦5,000,000) can leave the account in one day. `totals` counts
what has gone out or is on its way that Lagos day, bank charges included, and for a plan for
later also what else is scheduled for its day. A plan that would go over is shown with the
reason and no button to send it. `open()` checks again at the moment of sending, which covers
a tap after other payments went out, and scheduled and repeating plans. Pay runs started from
the portal are counted but not stopped: that check lives in the chat only.

A waiting plan that is over the limit is shown with an offer to split it (`suggestSplit`): as
many people as fit on its day, in list order, then the next ones on the following days, at
nine in the morning for a plan that was to be paid now. One button accepts and one cancels.
Accepting (`split`) is the approval for every part: the part for now is started as a Pay tap
would start it, and each later part is stored as scheduled with its own "Cancel it".

## Payments for later

A request with a day or a time is stored with `sendAt`, and its message carries a Schedule
button instead of Pay. The tap (by an allowed, unlocked user) is the approval: the plan becomes
`scheduled` and can be cancelled from its own button until its time. When the time comes
`claimNextDue` hands each plan to one server only, one plan at a time, and `startScheduled` opens the pay run through
the same code a Pay tap uses, so the balance, bank details changed since it was shown and
unfinished payments are all checked again. One that cannot be sent, or is more than six hours
late, is not sent: the chat is told why and gets it back as an ordinary request with a Pay
button. Scheduling is allowed before the money is in; the message says how much to top up.

A scheduled plan can be moved to another time: the model asks with `move_scheduled`, the
system shows the old and new time, and a tap moves it (the new time rides in the button).

A plan with `repeat` (weekly or monthly) is approved once, with one tap. It goes on until it is
stopped, and its message says so, unless a number of payments was given (`repeatTimes`). Each
time it comes due the next one is created first (its pay run key is made from the series and
its place in it, so this cannot happen twice), then this one is sent. From the second time on,
its people are checked again before it is announced or sent (`refreshLines`): anyone no longer
on record, anyone with a payment not finished, and anyone whose bank account on record is no
longer the one approved is left out, and the chat is told who and why. Amounts and accounts
stay as approved. Its buttons are "Skip this one" and "Stop repeating"; "Stop repeating" on the
message of an earlier payment stops what is left of the series.

A server that stops after claiming a plan and before opening its pay run leaves it `starting`.
Two minutes later `recoverStalledStarts` puts a plan that was scheduled back to `scheduled`,
and the next pass sends it: nothing was opened under its pay run key, so this cannot pay twice.

A plan that could not be sent keeps `owedNotSent` until its chat has been told and shown the
Pay button, so the message is tried again every half minute when Telegram cannot be reached;
its hour to be paid by hand starts when the message gets through. A reminder that fails is
unmarked and tried again the same way while there is still time before the payment goes.

The people in `TELEGRAM_ALLOWED_USER_IDS` are told about someone else's scheduled payment when
it is scheduled, moved, skipped, cancelled or stopped, when it starts, and when it is not sent.

What a scheduled plan is checked for beyond a Pay tap, because nobody is there when it goes:

- **Paid since.** If someone on it was sent the same amount after its message was drawn, by
  anything but its own series, it is not sent (`paidSince`): it comes back with a Pay button
  and the reason. The reminder says so an hour ahead.
- **Scheduled twice.** A new request never replaces a scheduled one. A request for later is
  marked under each person who already has a scheduled payment, and a request to send now
  under each person scheduled for the same amount; the system then says "Both will be sent
  unless you cancel one".
- **Who scheduled it.** The tap stands only while the person who tapped is still let in. When
  they are not, the plan is cancelled at its reminder or its time and the people in
  `TELEGRAM_ALLOWED_USER_IDS` are told. Those people can also see, cancel, skip and move what
  anyone scheduled; everyone else only their own. The person whose payment was changed is told.

About an hour before any scheduled plan goes out the chat gets a reminder with those buttons
(`claimReminders`), unless it was scheduled within 75 minutes of its time.

## Who says what

Anything about money that must be said the same way every time is said by the system in fixed
words, not by the model: the message with the button, a warning under it ("One thing before
you pay: …"), results, the questions after a payment, and every refusal on a button tap. The
model asks for what is missing and answers questions. What the system said is kept in the
conversation as a `[System note]`, so the model reads it as the system's words and not its own.

## What keeps replies quick

- Typed text and voice notes are worked on half a second after they arrive. Photos and files
  wait 1.2 seconds, because an album comes as several messages.
- The balance is asked for as soon as a message arrives (`balance.ts`), so it is ready by the
  time a plan needs it.
- Bank accounts on a list are confirmed side by side, spaced by the provider client.
- A plan tool is told whether the model has anything to add (`nothing_to_add`). When it has
  not and the result holds no warning, the turn ends on the card without another model call.
- A voice note's words reach the model with the staff names beside them, so a misheard name
  is matched without a lookup.
- People with no provider account yet are set up while the plan is being read
  (`setUpInBackground`), so a first payment does not wait for it after the tap. No money moves.
  A new person's record id is fixed when the plan is made (`reservedEmployee`), so paying, or
  asking for the plan again, finds the same provider account.
- While a payment is under way its result is looked for every second.

Each reply logs where its time went (`Payroll chat reply`, `Payroll chat turn`), and each
finished payment logs its stages (`Pay plan … salaries`).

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
| `notes.ts`                | How the warnings under a person begin, shared by the two above. |
| `report-pdf.ts`           | The PDF sent for a report of payments or of the staff list.     |
| `staff-change.service.ts` | Adding, changing and removing staff, applied on a Confirm tap.  |
| `voice.ts`                | Writing down voice notes.                                       |
| `balance.ts`              | The balance, asked for early and reused within one reply.       |
