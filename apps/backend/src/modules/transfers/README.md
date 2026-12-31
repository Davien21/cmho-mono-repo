# Transfers Module

Pays staff salaries by bank transfer through [Bachs](https://docs.bachs.io) Connect.

## How the money moves

The Bachs account belongs to the platform that runs payroll. Each employee is a Bachs
connected account that can only receive money.

1. The platform balance is funded by bank transfer into its naira virtual account.
2. **Transfer**: the salary moves from the platform balance to the employee's Bachs balance.
   This is instant and free.
3. **Payout**: the salary moves from the employee's Bachs balance to their bank account.
   Bachs charges ₦50 per payout, taken from the platform balance.
4. Bachs reports the result later with a `payout.paid` or `payout.failed` webhook
   (see the [webhooks module](../webhooks/README.md)).

Amounts are whole kobo inside the app and decimal naira strings (`"50000.00"`) at Bachs.
`utils/money.ts` converts between them.

## Setup

| Variable               | Purpose                                                              |
| ---------------------- | -------------------------------------------------------------------- |
| `BACHS_API_KEY`        | `sk_sandbox_…` talks to the sandbox, `sk_live_…` moves real money.   |
| `BACHS_WEBHOOK_SECRET` | Signing secret of the webhook endpoint that points at this API.      |

`BACHS_FUNDING_ACCOUNT_ID` is optional: the `acct_…` of a connected account with its own bank
number, in the hospital's name. Its balance counts as available for payroll, and any shortfall
on the platform is moved over (free) when a pay run starts.

The first two are optional at start-up: without `BACHS_API_KEY` the rest of the app runs and the
payroll endpoints answer `503`.

Sandbox and live are separate worlds at Bachs. An employee's ids are stored per key mode
(`employee.bachs_accounts.sandbox` and `.live`), every pay run and payment records the mode
it was made in, and a payment is never touched while the other mode's key is active.

## Employees

An employee needs an **email** (their own, not the platform's) and **bank details** to be
paid. When both are saved, the app creates their Bachs account and adds the bank as a payout
destination. When the bank changes, a new destination is added. Anything missing is created
when the employee is next paid.

## Endpoints

All of these need an admin session.

### Start a pay run

**POST** `/api/v1/transfers/single` pays one employee and waits until Bachs has accepted the
payout.

**POST** `/api/v1/transfers/multiple` opens a run for up to 100 employees and returns at once.
The payments are then sent four at a time, paced to stay inside Bachs' rate limit.

```json
{
  "employeeIds": ["64f…", "64f…"],
  "payRunKey": "0b0f6f0e-1d0e-4f0b-9a55-6f6c2f3f8a10"
}
```

`payRunKey` is required. The client makes one up per pay run (8 to 64 letters, numbers,
hyphens or underscores). Sending the same request again with the same key returns the run
that already exists and never pays twice.

A run is refused before any money moves when:

- an employee has no bank details or no email,
- a salary is under ₦100 or over ₦10,000,000,
- an employee still has an unfinished payment (pending, or failed with the money held),
- the available naira balance is less than the salaries plus ₦50 per employee.

### Read results

**GET** `/api/v1/transfers` lists pay runs. **GET** `/api/v1/transfers/:transferId` returns one
run with its payments. **GET** `/api/v1/transactions` lists payments.

Each payment has a `status` and a `fundsLocation`:

| `status`   | `fundsLocation`    | Meaning                                                        |
| ---------- | ------------------ | -------------------------------------------------------------- |
| `pending`  | `platform`         | Queued, nothing sent yet.                                      |
| `pending`  | `employee_balance` | Transferred, payout not created yet.                           |
| `pending`  | `in_transit`       | Payout is with the bank.                                       |
| `success`  | `bank`             | The salary reached the employee's bank.                        |
| `failed`   | `platform`         | Refused before any money moved. Just pay again.                |
| `failed`   | `employee_balance` | The payout failed. The salary sits in the employee's Bachs balance. |
| `reversed` | `platform`         | A failed salary that was returned to the platform balance.     |

**GET** `/api/v1/transactions` also takes `month` (`2026-12`) and `employee` (an employee
id). **GET** `/api/v1/transactions/months` returns one line per month with the amount paid and
how many payments were paid, pending, failed or returned. Months follow Lagos time.

**GET** `/api/v1/transactions/unfinished` lists the payments that stop an employee being paid
again: pending ones, and failed ones whose money is held for the employee.

**GET** `/api/v1/dashboard/funding-account` returns the bank account the hospital sends money
to (`accountNumber`, `accountName`, `bankName`), read from Bachs: the funding account's when
`BACHS_FUNDING_ACCOUNT_ID` is set, otherwise the platform's. `data` is `null` when there is
no number or the key has no `virtual_accounts:read` scope.

### Check pending payments

**POST** `/api/v1/transfers/reconcile` asks Bachs for the result of every pending payment.
The same check runs every five minutes, so a missed webhook or a restart in the middle of a
run is picked up without anyone doing anything.

### Recover a failed salary

When a payout fails, Bachs puts the money back in the **employee's** Bachs balance, not the
platform's. Two ways out:

**POST** `/api/v1/transactions/:id/retry-payout` pays it out again to the employee's current
bank details. Correct the bank first if that was the problem.

**POST** `/api/v1/transactions/:id/return-funds` moves it back to the platform balance and
marks the payment `reversed`.

## Never paying twice

- A pay run is unique per `payRunKey`, and a payment is unique per run and employee.
- Every payment's references come from its own id: `cmho-<id>` groups the transfer, and
  `cmho-<id>-p<attempt>` is both the payout reference and its idempotency key. Bachs refuses
  a payout reference that was already used.
- Before each step the payment records that it is about to try. If the answer never arrives
  (timeout, crash, 5xx), the payment stays pending and the next pass first asks Bachs whether
  the transfer or payout exists, and only sends it if it does not.
- A payment is locked while it is being worked on, so the status check, a repeated request and
  a retry cannot process it at the same time.

## Files

| File                         | Purpose                                                        |
| ---------------------------- | -------------------------------------------------------------- |
| `lib/bachs.ts`               | Bachs HTTP client: accounts, destinations, transfers, payouts. |
| `payroll.service.ts`         | Pay runs, settling a payment, retry, return, status check.     |
| `payroll.startup.ts`         | Renames old Paystack fields and schedules the status check.    |
| `transfers.controller.ts`    | HTTP handlers.                                                 |
| `../employees/employee-payout-account.service.ts` | Creates Bachs accounts and destinations. |

## Sandbox test data

Bank `033` with account `0000000000`, and bank `058` with account `0000000001`, resolve and
pay out successfully. Bank `998` with account `0001112224` cannot be looked up (send an
`account_name` with it) and makes the payout fail.
