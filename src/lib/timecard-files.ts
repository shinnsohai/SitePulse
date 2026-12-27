import type { Feature, FileContent, Row, Sheet as ExcelSheet } from "write-excel-file/browser";
import type { SheetCard } from "@/lib/timecard";
import { type Sheet, type SheetCell, type SheetImage, type Side, type Style, tabNames, timecardSheet } from "@/lib/timecard-sheet";

// Runs in the browser: the files are made on the phone or computer that saves them.

const FONT = "Calibri, 'Segoe UI', Roboto, 'Noto Sans SC', 'Microsoft YaHei', 'PingFang SC', sans-serif";
const PT = 4 / 3;

const hasSide = ({ sides }: Style, side: Side) => sides === "all" || sides === side || (Array.isArray(sides) && sides.includes(side));

type Picture = { bitmap: ImageBitmap };
export type Pictures = Map<string, Picture>;

/** Each picture once, however many cells it is in. One that does not load makes the whole file fail: a sheet must not lose a signature. */
export async function loadPictures(sheets: Sheet[]): Promise<Pictures> {
  const urls = [...new Set(sheets.flatMap((s) => s.images.map((i) => i.url)))];
  const pictures: Pictures = new Map();
  const next = async () => {
    for (let url = urls.pop(); url; url = urls.pop()) {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Picture not loaded: ${response.status}`);
      pictures.set(url, { bitmap: await createImageBitmap(await response.blob()) });
    }
  };
  await Promise.all(Array.from({ length: 6 }, next));
  return pictures;
}

/** As large as fits in the box, in its middle. */
function fit({ bitmap }: Picture, box: SheetImage) {
  const pad = box.onWhite ? 6 : 0;
  const scale = Math.min((box.width - 2 * pad) / bitmap.width, (box.height - 2 * pad) / bitmap.height);
  const [width, height] = [bitmap.width * scale, bitmap.height * scale];
  return { x: (box.width - width) / 2, y: (box.height - height) / 2, width, height };
}

function drawPicture(context: CanvasRenderingContext2D, picture: Picture, box: SheetImage, x: number, y: number) {
  if (box.onWhite) {
    context.fillStyle = "#FFFFFF";
    context.fillRect(x, y, box.width, box.height);
  }
  const place = fit(picture, box);
  context.imageSmoothingQuality = "high";
  context.drawImage(picture.bitmap, x + place.x, y + place.y, place.width, place.height);
}

function newCanvas(width: number, height: number, scale: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.scale(scale, scale);
  return { canvas, context };
}
const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("No picture"))), type, quality));

// ------------------------------------------------------------- screen and PDF

const total = (list: number[]) => list.reduce((sum, n) => sum + n, 0);
export const sheetSize = (sheet: Sheet) => ({ width: total(sheet.columns), height: total(sheet.rows) });

function words({ value, format }: SheetCell): string {
  if (typeof value !== "number") return value ?? "";
  return value.toFixed(format?.split(".")[1]?.length ?? 0);
}

export function drawSheet(sheet: Sheet, pictures: Pictures, scale: number): HTMLCanvasElement {
  const { width, height } = sheetSize(sheet);
  const { canvas, context } = newCanvas(width, height, scale);
  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, width, height);
  const boxOf = (c: SheetCell) => ({
    x: total(sheet.columns.slice(0, c.column)),
    y: total(sheet.rows.slice(0, c.row)),
    w: total(sheet.columns.slice(c.column, c.column + (c.columns ?? 1))),
    h: total(sheet.rows.slice(c.row, c.row + (c.rows ?? 1))),
  });
  for (const cell of sheet.cells) {
    if (!cell.style?.fill) continue;
    const { x, y, w, h } = boxOf(cell);
    context.fillStyle = cell.style.fill;
    context.fillRect(x, y, w, h);
  }
  for (const cell of sheet.cells) {
    const style = cell.style ?? {};
    const { x, y, w, h } = boxOf(cell);
    context.strokeStyle = style.line ?? "#000000";
    context.lineWidth = 1;
    const line = (x1: number, y1: number, x2: number, y2: number) => {
      context.beginPath();
      context.moveTo(x1, y1);
      context.lineTo(x2, y2);
      context.stroke();
    };
    if (hasSide(style, "top")) line(x, y + 0.5, x + w, y + 0.5);
    if (hasSide(style, "bottom")) line(x, y + h - 0.5, x + w, y + h - 0.5);
    if (hasSide(style, "left")) line(x + 0.5, y, x + 0.5, y + h);
    if (hasSide(style, "right")) line(x + w - 0.5, y, x + w - 0.5, y + h);

    const text = words(cell);
    if (!text) continue;
    context.fillStyle = style.color ?? "#000000";
    context.textAlign = style.align ?? "left";
    context.textBaseline = "middle";
    const font = (size: number) => `${style.italic ? "italic " : ""}${style.bold ? "bold " : ""}${size}px ${FONT}`;
    let size = (style.size ?? 11) * PT;
    const room = w - 6;
    context.font = font(size);
    let lines = text.split("\n");
    // A long name goes on two lines first, then gets smaller. What is only a little too wide stays on one line.
    if (lines.length === 1 && h > size * 2.4 && context.measureText(text).width > room * 1.12) lines = wrap(context, text, room);
    const widest = Math.max(...lines.map((l) => context.measureText(l).width));
    if (widest > room) {
      size *= room / widest;
      context.font = font(size);
    }
    const step = size * 1.2;
    const at = style.align === "right" ? x + w - 3 : style.align === "center" ? x + w / 2 : x + 3;
    const middle = style.valign === "bottom" ? y + h - 1 - (step * lines.length) / 2 : y + h / 2;
    lines.forEach((l, i) => context.fillText(l, at, middle + (i - (lines.length - 1) / 2) * step));
  }
  for (const image of sheet.images) drawPicture(context, pictures.get(image.url)!, image, image.x, image.y);
  return canvas;
}

function wrap(context: CanvasRenderingContext2D, text: string, room: number): string[] {
  const lines = [""];
  for (const word of text.split(" ")) {
    const longer = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
    if (context.measureText(longer).width <= room || lines.length === 2 || !lines[0]) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

/** A PDF with one JPEG on each A4 page, lying down. */
export async function picturesToPdf(pages: { jpeg: Uint8Array; width: number; height: number }[]): Promise<Blob> {
  const [paperWidth, paperHeight, margin] = [841.89, 595.28, 22];
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const write = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? encoder.encode(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, ...content: (string | Uint8Array)[]) => {
    offsets[id] = length;
    write(`${id} 0 obj\n`);
    content.forEach(write);
    write("\nendobj\n");
  };
  write("%PDF-1.4\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}] >>`);
  pages.forEach(({ jpeg, width, height }, i) => {
    const id = 3 + i * 3;
    const scale = Math.min((paperWidth - 2 * margin) / width, (paperHeight - 2 * margin) / height);
    const [w, h] = [width * scale, height * scale];
    const paint = `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${((paperWidth - w) / 2).toFixed(2)} ${((paperHeight - h) / 2).toFixed(2)} cm /P Do Q`;
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${paperWidth} ${paperHeight}] /Resources << /XObject << /P ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${paint.length} >>\nstream\n${paint}\nendstream`);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, "\nendstream");
  });
  const start = length;
  write(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`);
  write(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}

export async function timecardsPdf(cards: SheetCard[]): Promise<Blob> {
  const sheets = cards.map(timecardSheet);
  const pictures = await loadPictures(sheets);
  const pages = [];
  for (const sheet of sheets) {
    const canvas = drawSheet(sheet, pictures, 2);
    const jpeg = new Uint8Array(await (await toBlob(canvas, "image/jpeg", 0.88)).arrayBuffer());
    pages.push({ jpeg, width: canvas.width, height: canvas.height });
    canvas.width = 0; // phones run out of memory for canvases quickly
  }
  return picturesToPdf(pages);
}

// ----------------------------------------------------------------------- Excel

/** Prints each sheet on one page. */
const onePage: Feature<FileContent | string> = {
  files: {
    transform: {
      "xl/worksheets/sheet{id}.xml": {
        transform: (xml) => {
          const properties = '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>';
          const setup = '<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.3" bottom="0.3" header="0" footer="0"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="1"/>';
          return xml
            .replace(/<sheetPr[^>]*\/>|<sheetPr[^>]*>[^]*?<\/sheetPr>/, "")
            .replace(/(<worksheet[^>]*>)/, `$1${properties}`)
            .replace(/<(printOptions|pageMargins|pageSetup)[^>]*\/>/g, "")
            .replace(/(?=<drawing |<\/worksheet>)/, setup);
        },
      },
    },
  },
};

export function excelRows(sheet: Sheet): Row[] {
  const rows: Row[] = sheet.rows.map((height) => [
    { height: height * 0.75 },
    ...Array<null>(sheet.columns.length - 1).fill(null),
  ]);
  for (const cell of sheet.cells) {
    const { fill, color, bold, italic, size, align, valign, line } = cell.style ?? {};
    const on = (side: Side) => hasSide(cell.style ?? {}, side);
    const style = {
      height: sheet.rows[cell.row] * 0.75,
      ...(fill && { backgroundColor: fill }),
      ...(color && { textColor: color }),
      ...(bold && { fontWeight: "bold" as const }),
      ...(italic && { fontStyle: "italic" as const }),
      ...(size && { fontSize: size }),
      align,
      alignVertical: valign,
      wrap: typeof cell.value === "string" && cell.row > 2,
      ...(on("left") && { leftBorderStyle: "thin" as const, leftBorderColor: line }),
      ...(on("right") && { rightBorderStyle: "thin" as const, rightBorderColor: line }),
      ...(on("top") && { topBorderStyle: "thin" as const, topBorderColor: line }),
      ...(on("bottom") && { bottomBorderStyle: "thin" as const, bottomBorderColor: line }),
    };
    const span = { ...(cell.columns && { columnSpan: cell.columns }), ...(cell.rows && { rowSpan: cell.rows }) };
    rows[cell.row][cell.column] =
      typeof cell.value === "number"
        ? { value: cell.value, type: Number, format: cell.format, ...(cell.formula && { formula: cell.formula }), ...style, ...span }
        : cell.value
          ? { value: cell.value, type: String, ...style, ...span }
          : { ...style, ...span };
  }
  return rows;
}

export async function timecardsExcel(cards: SheetCard[]): Promise<Blob> {
  const { default: writeExcelFile } = await import("write-excel-file/browser");
  const sheets = cards.map(timecardSheet);
  const pictures = await loadPictures(sheets);
  // A picture is made small once for each size it is shown at.
  const made = new Map<string, Promise<Blob>>();
  const small = (image: SheetImage) => {
    const key = `${image.url} ${image.width} ${image.height}`;
    if (!made.has(key)) {
      const { canvas, context } = newCanvas(image.width, image.height, 3);
      drawPicture(context, pictures.get(image.url)!, image, 0, 0);
      made.set(key, toBlob(canvas, "image/png"));
    }
    return made.get(key)!;
  };
  const names = tabNames(cards);
  const book: ExcelSheet<FileContent>[] = [];
  for (const [i, sheet] of sheets.entries()) {
    const images = await Promise.all(
      sheet.images.map(async (image) => {
        const place = anchor(sheet, image);
        return { content: await small(image), contentType: "image/png", width: image.width, height: image.height, dpi: 96, ...place };
      }),
    );
    book.push({
      sheet: names[i],
      data: excelRows(sheet),
      columns: sheet.columns.map((width) => ({ width: (width - 5) / 7 })),
      showGridLines: false,
      ...(images.length > 0 && { images }),
    });
  }
  return writeExcelFile(book, { fontFamily: "Calibri", fontSize: 11, features: [onePage] }).toBlob();
}

/** The cell that a point is in, and how far into it. */
function anchor(sheet: Sheet, { x, y }: SheetImage) {
  const find = (sizes: number[], at: number) => {
    let index = 0;
    while (index < sizes.length - 1 && at >= sizes[index]) at -= sizes[index++];
    return { index, rest: at };
  };
  const [column, row] = [find(sheet.columns, x), find(sheet.rows, y)];
  return { anchor: { row: row.index + 1, column: column.index + 1 }, offsetX: column.rest, offsetY: row.rest };
}

export function save(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
