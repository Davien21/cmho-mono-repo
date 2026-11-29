import { env } from "../config/env";

const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const partsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: env.CARE_TIMEZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function agencyOffsetMs(instant: Date) {
  const parts = partsFormatter.formatToParts(instant);
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)!.value);

  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second")
  );

  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

// Medication times are wall-clock times in the agency's timezone, not the server's.
export function agencyTimeToDate(day: string, time = "00:00") {
  const [year, month, date] = day.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const guess = Date.UTC(year, month - 1, date, hour, minute);

  return new Date(guess - agencyOffsetMs(new Date(guess)));
}

export function agencyDay(instant = new Date()) {
  const parts = partsFormatter.formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)!.value;

  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function agencyDayRange(day = agencyDay()) {
  const start = agencyTimeToDate(day);
  return { start, end: new Date(start.getTime() + DAY) };
}

export const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

const timeLabelFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: env.CARE_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

const dateLabelFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: env.CARE_TIMEZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
});

export const agencyTimeLabel = (instant: Date) =>
  timeLabelFormatter.format(instant);

export const agencyDateLabel = (instant: Date) =>
  dateLabelFormatter.format(instant);
