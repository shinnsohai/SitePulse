import type { PDFFont, PDFImage, PDFPage } from "pdf-lib";

// Draws text and tables from top to bottom on A4 pages. For the files that are mostly tables.

export type Row = (string | null)[];
const EDGE = 44;
const LINE = 17;

export async function makePdf(title: string, { landscape = false } = {}) {
  const { PDFDocument, rgb, StandardFonts } = await import("pdf-lib");
  const [WIDTH, HEIGHT] = landscape ? [842, 595] : [595, 842];
  const pdf = await PDFDocument.create();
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
  const wrap = (s: string, font: PDFFont, size: number, width: number) => {
    const lines: string[] = [];
    let line = "";
    for (const word of clean(s).split(" ")) {
      if (line && font.widthOfTextAtSize(`${line} ${word}`, size) > width) {
        lines.push(line);
        line = "";
      }
      line = line ? `${line} ${word}` : word;
    }
    return line ? [...lines, line] : lines;
  };
  const [ink, grey, rule, band] = [rgb(0.05, 0.05, 0.06), rgb(0.4, 0.42, 0.44), rgb(0.87, 0.88, 0.89), rgb(0.96, 0.97, 0.97)];
  /** Each part has its own page numbers. */
  const parts: { name: string; pages: PDFPage[] }[] = [];
  let page: PDFPage;
  let y = 0;
  const add = () => {
    page = pdf.addPage([WIDTH, HEIGHT]);
    parts.at(-1)!.pages.push(page);
    y = HEIGHT - EDGE;
  };
  const room = (height: number) => { if (y - height < EDGE + 16) add(); };
  const images = new Map<Uint8Array, PDFImage | null>();

  return {
    /** Starts on a new page, with its name at the bottom of each of its pages. */
    part: (name: string) => {
      parts.push({ name, pages: [] });
      add();
    },
    room,
    gap: (height: number) => void (y -= height),
    /** In the top right corner of the page. A picture that cannot be read is left out. */
    logo: async (png: Uint8Array) => {
      if (!images.has(png)) images.set(png, await pdf.embedPng(png).catch(() => null));
      const image = images.get(png);
      if (!image) return;
      const { width, height } = image.scaleToFit(110, 60);
      page.drawImage(image, { x: WIDTH - EDGE - width, y: HEIGHT - EDGE - height + 8, width, height });
    },
    text: (s: string, size: number, { strong = false, quiet = false, gap = 5, width = WIDTH - 2 * EDGE } = {}) => {
      const font = strong ? bold : plain;
      for (const line of wrap(s, font, size, width)) {
        room(size + gap);
        y -= size;
        page.drawText(line, { x: EDGE, y, size, font, color: quiet ? grey : ink });
        y -= gap;
      }
    },
    /** The first columns, as many as `names`, are words and share the room that the numbers leave. */
    table: (head: Row | null, rows: Row[], { last, names = 1, share, wrapped = false }: { last?: Row; names?: number; /** Of the room for words, for tables that should look the same. */ share?: number[]; /** Long words go to the next line and are not cut. */ wrapped?: boolean } = {}) => {
      const size = 8.5;
      const all = [...(head ? [head] : []), ...rows, ...(last ? [last] : [])];
      const count = Math.max(...all.map((r) => r.length));
      const natural = Array.from({ length: count }, (_, i) => Math.max(...all.map((r) => bold.widthOfTextAtSize(clean(r[i] ?? ""), size))) + 14);
      const left = WIDTH - 2 * EDGE - 12 - natural.slice(names).reduce((a, b) => a + b, 0);
      const words = natural.slice(0, names);
      const wanted = words.reduce((a, b) => a + b, 0);
      // Without enough room, the widest columns are cut first.
      let most = Infinity;
      if (wanted > left) {
        let [rest, open] = [left, words.length];
        for (const w of [...words].sort((a, b) => a - b)) {
          if (w * open > rest) { most = rest / open; break; }
          rest -= w;
          open -= 1;
        }
      }
      const widths = natural.map((w, i) => (i >= names ? w : share ? share[i] * left : wanted > left ? Math.min(w, most) : (w / wanted) * left));
      const draw = (row: Row, font: PDFFont, quiet = false, fill = false) => {
        const cells = row.map((c, i) => (i < names && wrapped ? wrap(c ?? "", font, size, widths[i] - 8) : [fit(c ?? "", font, size, i < names ? widths[i] - 6 : widths[i])]));
        const height = LINE + (Math.max(1, ...cells.map((c) => c.length)) - 1) * 11;
        const at = page;
        room(height);
        if (page !== at && head && !fill) draw(head, bold, true, true);
        if (fill) page.drawRectangle({ x: EDGE, y: y - height, width: WIDTH - 2 * EDGE, height, color: band });
        let x = EDGE + 6;
        cells.forEach((lines, i) => {
          lines.forEach((s, n) => page.drawText(s, { x: i < names ? x : x + widths[i] - font.widthOfTextAtSize(s, size), y: y - 12 - n * 11, size, font, color: quiet ? grey : ink }));
          x += widths[i];
        });
        y -= height;
        page.drawLine({ start: { x: EDGE, y }, end: { x: WIDTH - EDGE, y }, thickness: 0.5, color: rule });
      };
      room(LINE * Math.min(3, all.length));
      if (head) draw(head, bold, true, true);
      for (const r of rows) draw(r, plain);
      if (last) draw(last, bold);
      y -= 4;
    },
    save: () => {
      for (const { name, pages } of parts) pages.forEach((p, i) => p.drawText(`${clean(name)}, page ${i + 1} of ${pages.length}`, { x: EDGE, y: 26, size: 8, font: plain, color: grey }));
      return pdf.save();
    },
  };
}
export const pdfFile = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: "application/pdf" });
