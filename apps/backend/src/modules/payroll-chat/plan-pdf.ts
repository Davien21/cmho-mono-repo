import PDFDocument from "pdfkit";
import { koboToNaira } from "../../utils/money";
import { PAYROLL_TIMEZONE } from "../transactions/transactions.service";
import {
  differsFromSalary,
  IPayPlan,
  IPayPlanLine,
  payableLines,
} from "./pay-plan.model";
import type { PlanTotals } from "./pay-plan.service";

const MARGIN = 40;
const ROW_PADDING = 5;
const INK = "#1b1f24";
const MUTED = "#5b6470";
const RULE = "#d8dde3";
const STRIPE = "#f5f7f9";

type Column = { title: string; width: number; align: "left" | "right" };

const COLUMNS: Column[] = [
  { title: "#", width: 24, align: "left" },
  { title: "Name", width: 190, align: "left" },
  { title: "Bank and account", width: 190, align: "left" },
  { title: "Amount (NGN)", width: 111, align: "right" },
];

// The warning column is added only when a plan has something to check.
const COLUMNS_WITH_WARNINGS: Column[] = [
  { title: "#", width: 24, align: "left" },
  { title: "Name", width: 150, align: "left" },
  { title: "Bank and account", width: 150, align: "left" },
  { title: "Amount (NGN)", width: 80, align: "right" },
  { title: "Check", width: 111, align: "left" },
];

// The built-in PDF fonts cover Western European letters only: no naira sign, no dotted vowels.
const plain = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/₦/g, "NGN ")
    .replace(/⚠️?/g, "Check:")
    .replace(/[^\n\x20-\x7e\xa0-\xff]/g, "");

const amount = (kobo: number) =>
  koboToNaira(kobo).toLocaleString("en-NG", {
    minimumFractionDigits: kobo % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });

const warningsOf = (line: IPayPlanLine) =>
  [
    ...line.notes
      .filter((note) => note.startsWith("⚠️"))
      .map((note) => plain(note.replace(/^⚠️?\s*/, ""))),
    ...(differsFromSalary(line)
      ? [`Salary on record is ${amount(line.salaryOnRecordKobo ?? 0)}`]
      : []),
  ].join("\n");

/** The full breakdown of a plan as a table, for plans too long to read in a chat message. */
export const renderPlanPdf = (plan: IPayPlan, totals: PlanTotals): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: MARGIN });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const width = doc.page.width - MARGIN * 2;
    const bottom = () => doc.page.height - MARGIN;
    const payable = payableLines(plan);
    const blocked = plan.lines.filter((line) => line.blockedReason);
    const hasWarnings = payable.some((line) => warningsOf(line));
    const columns = hasWarnings ? COLUMNS_WITH_WARNINGS : COLUMNS;

    const today = new Intl.DateTimeFormat("en-GB", {
      timeZone: PAYROLL_TIMEZONE,
      dateStyle: "long",
      timeStyle: "short",
    }).format(new Date());

    const sendAt = plan.sendAt
      ? new Intl.DateTimeFormat("en-GB", {
          timeZone: PAYROLL_TIMEZONE,
          dateStyle: "full",
          timeStyle: "short",
        }).format(plan.sendAt)
      : null;
    doc
      .fillColor(INK)
      .font("Helvetica-Bold")
      .fontSize(18)
      .text(sendAt ? `Payment list for ${sendAt}` : "Payment list", MARGIN, MARGIN);
    doc
      .font("Helvetica")
      .fontSize(10)
      .fillColor(MUTED)
      .text(
        `${today}  ·  ${payable.length} to pay${blocked.length ? `  ·  ${blocked.length} cannot be paid` : ""}${plan.mode === "sandbox" ? "  ·  Test mode" : ""}`
      );
    doc.moveDown(0.8);

    const summary: [string, string][] = [
      ["To pay", `NGN ${amount(totals.salariesKobo)}`],
      ["Bank charges", `NGN ${amount(totals.chargesKobo)}`],
      ["Leaves balance", `NGN ${amount(totals.totalKobo)}`],
      [
        "Balance",
        totals.shortKobo > 0
          ? `NGN ${amount(totals.availableKobo)}  (short by NGN ${amount(totals.shortKobo)})`
          : `NGN ${amount(totals.availableKobo)}  (enough)`,
      ],
    ];
    for (const [label, value] of summary) {
      const y = doc.y;
      const isTotal = label === "To pay";
      doc.font("Helvetica").fontSize(10).fillColor(MUTED).text(label, MARGIN, y);
      doc
        .font(isTotal ? "Helvetica-Bold" : "Helvetica")
        .fillColor(INK)
        .text(value, MARGIN + 90, y);
    }
    doc.moveDown(1);

    const drawRow = (cells: string[], options: { header?: boolean; striped?: boolean }) => {
      doc.font(options.header ? "Helvetica-Bold" : "Helvetica").fontSize(9);
      const heights = cells.map((cell, index) =>
        doc.heightOfString(cell || " ", { width: columns[index].width - ROW_PADDING * 2 })
      );
      const height = Math.max(...heights) + ROW_PADDING * 2;
      if (doc.y + height > bottom()) {
        doc.addPage();
        if (!options.header) drawRow(columns.map((c) => c.title), { header: true });
        doc.font("Helvetica").fontSize(9);
      }

      const y = doc.y;
      if (options.header || options.striped) {
        doc.rect(MARGIN, y, width, height).fill(options.header ? RULE : STRIPE);
      }
      let x = MARGIN;
      cells.forEach((cell, index) => {
        const column = columns[index];
        doc
          .fillColor(options.header ? INK : index === 4 ? MUTED : INK)
          .text(cell, x + ROW_PADDING, y + ROW_PADDING, {
            width: column.width - ROW_PADDING * 2,
            align: column.align,
          });
        x += column.width;
      });
      doc.y = y + height;
      doc.x = MARGIN;
    };

    drawRow(columns.map((c) => c.title), { header: true });
    payable.forEach((line, index) => {
      const bank = line.bank
        ? `${line.bank.bank_name}\n${line.bank.account_number}`
        : "";
      const cells = [String(index + 1), plain(line.name), plain(bank), amount(line.amountKobo)];
      drawRow(hasWarnings ? [...cells, warningsOf(line)] : cells, {
        striped: index % 2 === 1,
      });
    });

    if (blocked.length > 0) {
      doc.moveDown(1.2);
      if (doc.y + 60 > bottom()) doc.addPage();
      doc.font("Helvetica-Bold").fontSize(11).fillColor(INK).text("Cannot be paid", MARGIN);
      doc.moveDown(0.3);
      blocked.forEach((line) => {
        doc
          .font("Helvetica")
          .fontSize(9)
          .fillColor(INK)
          .text(
            plain(`${line.listedName} (NGN ${amount(line.amountKobo)}): ${line.blockedReason}`),
            MARGIN,
            doc.y,
            { width }
          );
        doc.moveDown(0.2);
      });
    }

    doc.end();
  });
