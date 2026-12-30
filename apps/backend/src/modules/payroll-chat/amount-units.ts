const MIN_NAIRA = 100;
const IMPLAUSIBLE_SHORTHAND = 1000;

const isNear = (amount: number, salary: number) =>
  salary > 0 && amount / salary >= 0.5 && amount / salary <= 2;

type Unit = "naira" | "thousands";

const evidenceFrom = (written: number, salary: number | null): Unit | null => {
  if (!salary) return null;
  const asNaira = isNear(written, salary);
  const asThousands = isNear(written * 1000, salary);
  if (asNaira === asThousands) return null;
  return asNaira ? "naira" : "thousands";
};

/**
 * Lists write "50" for ₦50,000 as often as "50,000". The salary on record settles which one a
 * row means; the reader's own guess is used only where no record can.
 * Returns the amount in naira for each row.
 */
export const resolveWrittenAmounts = (
  rows: { written: number; salaryOnRecord: number | null }[],
  readerSaysThousands: boolean
): number[] => {
  const evidence = rows.map((row) => evidenceFrom(row.written, row.salaryOnRecord));
  const votes = (unit: Unit) => evidence.filter((e) => e === unit).length;
  const listUnit: Unit =
    votes("thousands") > votes("naira")
      ? "thousands"
      : votes("naira") > votes("thousands")
        ? "naira"
        : readerSaysThousands
          ? "thousands"
          : "naira";

  return rows.map((row, index) => {
    let unit = evidence[index] ?? listUnit;
    if (!evidence[index]) {
      // No record to go by: nobody writes 1,500 to mean 1.5 million, or 50 to mean fifty naira.
      if (row.written >= IMPLAUSIBLE_SHORTHAND) unit = "naira";
      else if (row.written < MIN_NAIRA) unit = "thousands";
    }
    return unit === "thousands" ? row.written * 1000 : row.written;
  });
};
