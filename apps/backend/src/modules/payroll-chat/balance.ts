import payrollService from "../transfers/payroll.service";

type Balance = Awaited<ReturnType<typeof payrollService.getPayrollBalance>>;

// Asking the provider takes about a second, and a plan needs the answer at its very end. So it
// is asked for when the message arrives, while the model is still reading, and that answer is
// used if the reply needs one. Paying checks the balance again itself.
const FRESH_FOR_MS = 20_000;

let latest: { askedAt: number; answer: Promise<Balance> } | null = null;

export const askForBalance = () => {
  const asked = { askedAt: Date.now(), answer: payrollService.getPayrollBalance() };
  latest = asked;
  asked.answer.catch(() => {
    if (latest === asked) latest = null;
  });
  return asked.answer;
};

export const freshBalance = () =>
  latest && Date.now() - latest.askedAt < FRESH_FOR_MS
    ? latest.answer.catch(() => payrollService.getPayrollBalance())
    : askForBalance();
