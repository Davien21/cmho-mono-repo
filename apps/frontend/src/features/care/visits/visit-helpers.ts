import { formatTime, toDayString } from "@/lib/care";
import { IVisit } from "@/types/care";

export type VisitStep =
  | "details"
  | "change"
  | "cancel"
  | "complete"
  | "checkIn"
  | "checkOut"
  | "done";

export const visitTimeRange = (visit: IVisit) =>
  `${formatTime(visit.scheduledStart)} to ${formatTime(visit.scheduledEnd)}`;

export const hasNotStarted = (visit: IVisit) =>
  visit.status === "scheduled" || visit.status === "missed";

const MINUTE = 60 * 1000;

export interface VisitFormValue {
  staff: string;
  date: string;
  time: string;
  length: number;
  purpose: string;
}

const pad = (value: number) => String(value).padStart(2, "0");

export const newVisitForm = (day: Date): VisitFormValue => {
  const now = new Date();
  const isToday = toDayString(day) === toDayString(now);
  const hour = isToday ? Math.min(now.getHours() + 1, 23) : 9;

  return {
    staff: "",
    date: toDayString(day),
    time: `${pad(hour)}:00`,
    length: 60,
    purpose: "",
  };
};

export const visitFormFrom = (visit: IVisit): VisitFormValue => {
  const start = new Date(visit.scheduledStart);
  const end = new Date(visit.scheduledEnd);

  return {
    staff: visit.staff?._id ?? "",
    date: toDayString(start),
    time: `${pad(start.getHours())}:${pad(start.getMinutes())}`,
    length: Math.round((end.getTime() - start.getTime()) / MINUTE),
    purpose: visit.purpose ?? "",
  };
};

export const visitTimes = (value: VisitFormValue) => {
  const start = new Date(`${value.date}T${value.time}`);

  return {
    scheduledStart: start.toISOString(),
    scheduledEnd: new Date(start.getTime() + value.length * MINUTE).toISOString(),
  };
};
