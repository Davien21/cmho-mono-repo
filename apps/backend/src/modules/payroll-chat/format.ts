import { koboToNaira } from "../../utils/money";
import { PAYROLL_TIMEZONE } from "../transactions/transactions.service";

export const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export const naira = (kobo: number) =>
  `₦${koboToNaira(kobo).toLocaleString("en-NG", {
    minimumFractionDigits: kobo % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

export const people = (count: number) =>
  count === 1 ? "1 person" : `${count} people`;

export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

export const timeParts = (date: Date, length: "long" | "short") => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: PAYROLL_TIMEZONE,
    weekday: length,
    day: "numeric",
    month: length,
    hour: "numeric",
    minute: "2-digit",
    // Not hour12: with en-GB that counts noon and midnight as 0, so 12:30 read "0:30 pm".
    hourCycle: "h12",
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: `${part("weekday")} ${part("day")} ${part("month")}`,
    time: `${part("hour")}:${part("minute")} ${part("dayPeriod").toLowerCase()}`,
  };
};

/** "Friday 2 January", in Lagos time. */
export const dayText = (date: Date) => timeParts(date, "long").day;

/** "Friday 2 January at 9:00 am", in Lagos time. */
export const whenText = (date: Date) => {
  const { day, time } = timeParts(date, "long");
  return `${day} at ${time}`;
};
