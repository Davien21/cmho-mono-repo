import PDFDocument from "pdfkit";
import { PAYROLL_TIMEZONE } from "../transactions/transactions.service";

const MARGIN = 40;
const ROW_PADDING = 5;
const INK = "#1b1f24";
const MUTED = "#5b6470";
const RULE = "#d8dde3";
const STRIPE = "#f5f7f9";

export interface ReportColumn {
  title: string;
  /** Share of the page width, out of the sum of all columns' shares. */
  share: number;
  align?: "left" | "right";
}

export interface Report {
  title: string;
  subtitle: string;
  summary: [label: string, value: string][];
  columns: ReportColumn[];
  rows: string[][];
}

// The built-in PDF fonts cover Western European letters only: no naira sign, no dotted vowels.
const plain = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/₦/g, "NGN ")
    .replace(/[^\n\x20-\x7e\xa0-\xff]/g, "");

/** A report as a table with a short summary above it. */
export const renderReportPdf = (report: Report): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: MARGIN });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const width = doc.page.width - MARGIN * 2;
    const bottom = () => doc.page.height - MARGIN;
    const shares = report.columns.reduce((sum, column) => sum + column.share, 0);
    const widths = report.columns.map((column) => (width * column.share) / shares);

    const made = new Intl.DateTimeFormat("en-GB", {
      timeZone: PAYROLL_TIMEZONE,
      dateStyle: "long",
      timeStyle: "short",
    }).format(new Date());

    doc.fillColor(INK).font("Helvetica-Bold").fontSize(18).text(plain(report.title), MARGIN, MARGIN);
    doc
      .font("Helvetica")
      .fontSize(10)
      .fillColor(MUTED)
      .text(plain(`${report.subtitle}  ·  Made ${made}`));
    doc.moveDown(0.8);

    for (const [label, value] of report.summary) {
      const y = doc.y;
      doc.font("Helvetica").fontSize(10).fillColor(MUTED).text(plain(label), MARGIN, y);
      doc.font("Helvetica-Bold").fillColor(INK).text(plain(value), MARGIN + 130, y);
    }
    doc.moveDown(1);

    const drawRow = (cells: string[], options: { header?: boolean; striped?: boolean }) => {
      doc.font(options.header ? "Helvetica-Bold" : "Helvetica").fontSize(9);
      const heights = cells.map((cell, index) =>
        doc.heightOfString(cell || " ", { width: widths[index] - ROW_PADDING * 2 })
      );
      const height = Math.max(...heights) + ROW_PADDING * 2;
      if (doc.y + height > bottom()) {
        doc.addPage();
        if (!options.header) drawRow(report.columns.map((c) => c.title), { header: true });
        doc.font("Helvetica").fontSize(9);
      }

      const y = doc.y;
      if (options.header || options.striped) {
        doc.rect(MARGIN, y, width, height).fill(options.header ? RULE : STRIPE);
      }
      let x = MARGIN;
      cells.forEach((cell, index) => {
        doc.fillColor(INK).text(cell, x + ROW_PADDING, y + ROW_PADDING, {
          width: widths[index] - ROW_PADDING * 2,
          align: report.columns[index].align ?? "left",
        });
        x += widths[index];
      });
      doc.y = y + height;
      doc.x = MARGIN;
    };

    drawRow(report.columns.map((c) => c.title), { header: true });
    report.rows.forEach((row, index) => drawRow(row.map(plain), { striped: index % 2 === 1 }));
    if (report.rows.length === 0) {
      doc.moveDown(0.6);
      doc.font("Helvetica").fontSize(10).fillColor(MUTED).text("Nothing to show.", MARGIN);
    }

    doc.end();
  });
