const NAIRA_AMOUNT = /^-?\d+(\.\d{1,2})?$/;

export const nairaToKobo = (naira: number): number => Math.round(naira * 100);

export const koboToNaira = (kobo: number): number => kobo / 100;

export const koboToNairaString = (kobo: number): string => {
  if (!Number.isSafeInteger(kobo) || kobo < 0) {
    throw new Error(`Invalid kobo amount: ${kobo}`);
  }

  return `${Math.floor(kobo / 100)}.${String(kobo % 100).padStart(2, "0")}`;
};

export const nairaStringToKobo = (amount: string): number => {
  if (!NAIRA_AMOUNT.test(amount)) {
    throw new Error(`Invalid naira amount: ${amount}`);
  }

  const isNegative = amount.startsWith("-");
  const [naira, fraction = ""] = amount.replace("-", "").split(".");
  const kobo = Number(naira) * 100 + Number(fraction.padEnd(2, "0"));

  return isNegative ? -kobo : kobo;
};

export const formatKoboAsNaira = (kobo: number): string =>
  `₦${koboToNaira(kobo).toLocaleString("en-NG", {
    minimumFractionDigits: 2,
  })}`;
