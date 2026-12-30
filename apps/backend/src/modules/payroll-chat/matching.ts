import { BachsBank } from "../../lib/bachs.types";
import { IEmployee } from "../employees/employees.types";

const TITLES = new Set([
  "mr", "mrs", "miss", "ms", "dr", "nurse", "pharm", "engr", "chief", "alhaji",
  "alhaja", "pastor", "rev", "prof", "sir", "madam", "barr",
]);

const BANK_FILLER = new Set([
  "bank", "plc", "ltd", "limited", "nigeria", "nig", "of", "the", "microfinance",
  "mfb", "digital", "services",
]);

const BANK_ALIASES: Record<string, string> = {
  gtb: "guaranty trust",
  gtbank: "guaranty trust",
  gt: "guaranty trust",
  uba: "united africa",
  fcmb: "first city monument",
  fbn: "first",
  firstbank: "first",
  stanbic: "stanbic ibtc",
  monie: "moniepoint",
  "monie point": "moniepoint",
  "o pay": "opay",
  "palm pay": "palmpay",
};

const words = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

export const nameTokens = (name: string) =>
  words(name).filter((word) => !TITLES.has(word));

// "Halima Y." is Halima Yusuf: a single letter stands for a name that starts with it.
const isSameToken = (a: string, b: string) =>
  a === b ||
  (a.length === 1 && b.startsWith(a)) ||
  (b.length === 1 && a.startsWith(b));

const isSubset = (small: string[], big: string[]) =>
  small.some((token) => big.includes(token)) &&
  small.every((token) => big.some((other) => isSameToken(token, other)));

export const isSameName = (a: string, b: string) => {
  const first = nameTokens(a);
  const second = nameTokens(b);
  return isSubset(first, second) || isSubset(second, first);
};

/** At least two name parts in common, which is how banks and lists usually differ. */
export const namesOverlap = (a: string, b: string) => {
  const second = nameTokens(b);
  const shared = nameTokens(a).filter((token) => second.includes(token));
  return shared.length >= Math.min(2, second.length);
};

export type EmployeeMatch =
  | { kind: "found"; employee: IEmployee; by: "account" | "name" }
  | { kind: "unclear"; candidates: IEmployee[] }
  | { kind: "none" };

export const matchEmployee = (
  listedName: string,
  accountNumber: string | undefined,
  employees: IEmployee[]
): EmployeeMatch => {
  if (accountNumber) {
    const byAccount = employees.filter(
      (employee) => employee.bank?.account_number === accountNumber
    );
    if (byAccount.length === 1) {
      return { kind: "found", employee: byAccount[0], by: "account" };
    }
  }

  const listed = nameTokens(listedName);
  if (listed.length === 0) return { kind: "none" };

  const exact = employees.filter((employee) => {
    const tokens = nameTokens(employee.name);
    return tokens.length === listed.length && isSubset(listed, tokens);
  });
  if (exact.length === 1) return { kind: "found", employee: exact[0], by: "name" };
  if (exact.length > 1) return { kind: "unclear", candidates: exact };

  const partial = employees.filter((employee) =>
    isSameName(listedName, employee.name)
  );
  if (partial.length === 1) {
    return { kind: "found", employee: partial[0], by: "name" };
  }
  if (partial.length > 1) return { kind: "unclear", candidates: partial };

  return { kind: "none" };
};

const bankWords = (name: string) => {
  const lowered = words(name).join(" ");
  const expanded = Object.entries(BANK_ALIASES).reduce(
    (text, [alias, full]) =>
      text.replace(new RegExp(`(^| )${alias}( |$)`, "g"), ` ${full} `),
    lowered
  );
  return words(expanded).filter((word) => !BANK_FILLER.has(word));
};

const bankScore = (query: string[], candidate: string[]) => {
  if (query.length === 0 || candidate.length === 0) return 0;
  const shared = query.filter((word) => candidate.includes(word)).length;
  if (shared === 0) {
    const joined = candidate.join("");
    return query.join("").length >= 4 && joined.includes(query.join(""))
      ? 0.5
      : 0;
  }
  const isWhole =
    shared === query.length && shared === candidate.length ? 0.2 : 0;
  return shared / query.length + shared / (candidate.length * 10) + isWhole;
};

export type BankMatch =
  | { kind: "found"; bank: BachsBank }
  | { kind: "unclear"; suggestions: BachsBank[] };

export const matchBank = (query: string, banks: BachsBank[]): BankMatch => {
  const byCode = banks.find((bank) => bank.code === query.trim());
  if (byCode) return { kind: "found", bank: byCode };

  const wanted = bankWords(query);
  const ranked = banks
    .map((bank) => ({ bank, score: bankScore(wanted, bankWords(bank.name)) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  const [best, next] = ranked;
  if (best && best.score >= 1 && (!next || best.score - next.score > 0.05)) {
    return { kind: "found", bank: best.bank };
  }

  return { kind: "unclear", suggestions: ranked.slice(0, 4).map((e) => e.bank) };
};
