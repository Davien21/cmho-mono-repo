/** How the notes under a person begin. The message under a card is worded from these. */
export const HARD_TO_READ = "⚠️ Hard to read, please check: ";
export const HELD_UNDER = "⚠️ The bank has this account under ";
export const NOT_ON_RECORD = "⚠️ Not the account on record";
export const PAID_TODAY = "⚠️ Already paid ";
/** Followed by the amount and the time of another payment already scheduled for this person. */
export const ALSO_SCHEDULED = "⚠️ Also scheduled: ";
export const LISTED_TWICE = "⚠️ On the list twice. I've counted one.";
/** Followed by the one name that was given for someone whose record has more. */
export const ONE_NAME_ONLY = "⚠️ Matched from one name: ";

/** Why someone cannot be put on a new request while a failed payment of theirs is held. */
export const STILL_WAITING = "didn't go through and is still waiting";

export const isCaution = (note: string) => note.startsWith("⚠️");

/** "A", "A or B", "A, B or C". */
export const oneOf = (names: string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
