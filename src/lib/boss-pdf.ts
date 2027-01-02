import type { PDFFont, PDFPage } from "pdf-lib";
import { type Total, PROBLEMS } from "@/lib/claims";
import { formatDate, monthName } from "@/lib/dates";
import { marginShare, type MoneyMonth, type MonthSteps, shortfall, stepCounts } from "@/lib/money";
import { money } from "@/lib/pay";

// The short report for the boss: one or two pages with the totals. The office file has the details.

export type BossInput = {
  month: string;
  until: string;
  now: MoneyMonth;
  before: { until: string; total: Total } | null;
  steps: MonthSteps;
  /** What else is missing, such as a package without a claim sheet. */
  missing: string[];
  today: string;
};
type Row = (string | null)[];
const [WIDTH, HEIGHT, EDGE] = [595, 842, 44];
/** More packages than this go to the Excel file. */
const MOST = 25;

/** What is in the report, apart from how it is drawn. */
export function bossTables({ now, before, steps }: Pick<BossInput, "now" | "before" | "steps">): { title: string; head: string[]; rows: Row[]; last?: Row; note?: string }[] {
  const t = now.total;
  const line = (name: string, key: "claimed" | "pay" | "sub" | "cost" | "difference"): Row => [name, money(t[key]), ...(before ? [money(before.total[key]), `${t[key] - before.total[key] > 0.004 ? "+" : ""}${money(t[key] - before.total[key])}`] : [])];
  const totals = (title: string, head: string, list: Total[]) => ({
    title, head: [head, "Claimed", "Own pay", "Subcontractors", "Company cost", "Margin", "%"],
    rows: list.slice(0, MOST).map((x): Row => [x.name, money(x.claimed), money(x.pay), money(x.sub), money(x.cost), money(x.difference), marginShare(x)]),
    note: list.length > MOST ? `The ${MOST} with the lowest margin. The other ${list.length - MOST} are in the office file.` : undefined,
  });
  const claims = steps.claims;
  const sum = (of: (c: (typeof claims)[number]) => number) => money(claims.reduce((n, c) => n + of(c), 0));
  const short = shortfall(claims);
  return [
    { title: "The month", head: ["", "This month", ...(before ? [`Up to ${formatDate(before.until)}`, "Change"] : [])], rows: [line("Claimed from clients", "claimed"), line("Own workers' pay", "pay"), line("Subcontractors", "sub"), line("Company cost", "cost")], last: line("Margin", "difference") },
    {
      title: "Claims", head: ["Claim sheet", "Status", "Claimed", "Certified", "Less than claimed"],
      rows: claims.map((c) => { const less = c.certified === null ? null : c.amount - c.certified; return [c.name, c.status, money(c.amount), c.certified === null ? null : money(c.certified), less === null || Math.abs(less) < 0.005 ? null : money(less)]; }),
      last: claims.length > 1 ? ["Total", null, sum((c) => c.amount), sum((c) => c.certified ?? 0), short === 0 ? null : money(short)] : undefined,
      note: `Own workers' pay: ${steps.pay.status}.${steps.subs.length > 0 ? ` Subcontractors: ${stepCounts(steps.subs)}.` : ""}`,
    },
    totals("By client", "Client", now.by.client), totals("By package, lowest margin first", "Package", now.by.package), totals("By the company of the workers", "Company", now.by.company),
  ];
}

export async function bossPdf(input: BossInput): Promise<Uint8Array> {
  const { PDFDocument, rgb, StandardFonts } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const title = `Money report, ${monthName(input.month)}`;
  pdf.setTitle(title);
  const [plain, bold] = [await pdf.embedFont(StandardFonts.Helvetica), await pdf.embedFont(StandardFonts.HelveticaBold)];
  const known = new Set(plain.getCharacterSet());
  // The fonts that every PDF reader has only know Latin letters.
  const clean = (s: string) => [...s].map((c) => (known.has(c.codePointAt(0)!) ? c : "?")).join("");
  const fit = (s: string, font: PDFFont, size: number, width: number) => {
    const text = clean(s);
    if (font.widthOfTextAtSize(text, size) <= width) return text;
    let n = text.length;
    while (n > 1 && font.widthOfTextAtSize(`${text.slice(0, n)}...`, size) > width) n -= 1;
    return `${text.slice(0, n).trimEnd()}...`;
  };
  const [ink, grey, rule, band] = [rgb(0.05, 0.05, 0.06), rgb(0.4, 0.42, 0.44), rgb(0.87, 0.88, 0.89), rgb(0.96, 0.97, 0.97)];
  let page: PDFPage = pdf.addPage([WIDTH, HEIGHT]);
  let y = HEIGHT - EDGE;
  const room = (height: number) => { if (y - height < EDGE + 16) { page = pdf.addPage([WIDTH, HEIGHT]); y = HEIGHT - EDGE; } };
  const text = (s: string, size: number, { font = plain, color = ink, gap = 5 } = {}) => {
    // Wrapped at the edge of the page.
    let line = "";
    const put = () => { room(size + gap); y -= size; page.drawText(line, { x: EDGE, y, size, font, color }); y -= gap; line = ""; };
    for (const word of clean(s).split(" ")) {
      if (line && font.widthOfTextAtSize(`${line} ${word}`, size) > WIDTH - 2 * EDGE) put();
      line = line ? `${line} ${word}` : word;
    }
    if (line) put();
  };
  const table = (head: string[], rows: Row[], last?: Row) => {
    const size = 8.5;
    const inner = WIDTH - 2 * EDGE - 12;
    const all = [head, ...rows, ...(last ? [last] : [])];
    // The numbers get the room they need, and the name the rest.
    const widths = head.map((_, i) => (i === 0 ? 0 : Math.max(...all.map((r) => bold.widthOfTextAtSize(clean(r[i] ?? ""), size))) + 14));
    widths[0] = inner - widths.reduce((a, b) => a + b, 0);
    const draw = (row: Row, font: PDFFont, color = ink, fill = false) => {
      if (fill) page.drawRectangle({ x: EDGE, y: y - 17, width: WIDTH - 2 * EDGE, height: 17, color: band });
      let x = EDGE + 6;
      row.forEach((c, i) => {
        const s = fit(c ?? "", font, size, i === 0 ? widths[0] - 6 : widths[i]);
        page.drawText(s, { x: i === 0 ? x : x + widths[i] - font.widthOfTextAtSize(s, size), y: y - 12, size, font, color });
        x += widths[i];
      });
      y -= 17;
      page.drawLine({ start: { x: EDGE, y }, end: { x: WIDTH - EDGE, y }, thickness: 0.5, color: rule });
    };
    room(17 * Math.min(3, all.length));
    draw(head, bold, grey, true);
    for (const r of rows) {
      const at = page;
      room(17);
      if (page !== at) draw(head, bold, grey, true);
      draw(r, plain);
    }
    if (last) { room(17); draw(last, bold); }
    y -= 4;
  };

  text(title, 20, { font: bold, gap: 7 });
  text(`Site Pulse by Clarity E&C. Up to ${formatDate(input.until)}, before GST. Made on ${formatDate(input.today)}.`, 9, { color: grey, gap: 12 });
  const t = input.now.total;
  text(`${t.missing > 0 ? "Margin, not complete" : "Margin"}: ${money(t.difference)}${marginShare(t) && `, ${marginShare(t)} of the claim`}`, 13, { font: bold, gap: 10 });
  const gaps = [...input.now.missing.map((m) => `${PROBLEMS[m.problem]}: ${m.rows} ${m.rows === 1 ? "row" : "rows"}`), ...input.missing];
  if (gaps.length > 0) text(`Missing: ${gaps.join("; ")}.${t.missing > 0 ? " These rows count in neither the claim nor the cost, so the totals can be lower than the claim sheets and the pay." : ""}`, 9, { gap: 4 });
  for (const s of bossTables(input)) {
    if (s.rows.length === 0 && !s.note) continue;
    y -= 10;
    room(70);
    text(s.title, 11, { font: bold, gap: 7 });
    if (s.rows.length > 0) table(s.head, s.rows, s.last);
    if (s.note) text(s.note, 8.5, { color: grey });
  }
  const pages = pdf.getPages();
  pages.forEach((p, i) => p.drawText(`${clean(title)}, page ${i + 1} of ${pages.length}`, { x: EDGE, y: 26, size: 8, font: plain, color: grey }));
  return pdf.save();
}
