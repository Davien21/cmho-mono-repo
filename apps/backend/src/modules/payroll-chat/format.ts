import { koboToNaira } from "../../utils/money";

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
