import { PDFDocument, PDFName, rgb, type PDFFont } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fontData from "../../public/fonts/LiberationSans-Regular.ttf?inline";
import type { WorksheetEntry } from "./contact-worksheet";

export const WORKSHEET = { width: 612, height: 792, margin: 28, gutter: 18, columnWidth: 269, top: 730, bottom: 38, nameSize: 9, addressSize: 8.5, lineHeight: 10.5, checkbox: 8 } as const;
type Block = { entry: WorksheetEntry; names: string[]; lines: string[]; x: number; top: number; height: number; page: number };
async function fontFor(doc: PDFDocument) {
  doc.registerFontkit(fontkit);
  return doc.embedFont(Uint8Array.from(atob(fontData.slice(fontData.indexOf(",") + 1)), c => c.charCodeAt(0)), { subset: true });
}
function wrap(text: string, font: PDFFont, size: number, width: number) {
  const result: string[] = []; let line = "";
  const supported = new Set(font.getCharacterSet());
  for (const char of text) if (!supported.has(char.codePointAt(0)!)) throw new Error("Un caractère ne peut pas être imprimé avec la police disponible.");
  for (const word of text.match(/\S+/g) ?? []) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue; }
    if (line) result.push(line);
    line = "";
    // Long unbroken words wrap without dropping any characters.
    for (const char of word) {
      if (font.widthOfTextAtSize(line + char, size) > width) { result.push(line); line = ""; }
      line += char;
    }
  }
  if (line) result.push(line);
  return result;
}
export async function layoutWorksheet(entries: WorksheetEntry[]) {
  const doc = await PDFDocument.create(); const font = await fontFor(doc);
  const blocks: Block[] = []; let page = 0, column = 0, top: number = WORKSHEET.top;
  for (const entry of entries) {
    const names = wrap(entry.name, font, WORKSHEET.nameSize, WORKSHEET.columnWidth - 14);
    const lines = entry.address.flatMap(line => wrap(line, font, WORKSHEET.addressSize, WORKSHEET.columnWidth - 14));
    const height = (names.length + lines.length) * WORKSHEET.lineHeight + 7;
    if (height > WORKSHEET.top - WORKSHEET.bottom) throw new Error("Une entrée est trop longue pour une page Lettre.");
    if (top - height < WORKSHEET.bottom) { column++; top = WORKSHEET.top; if (column === 2) { page++; column = 0; } }
    blocks.push({ entry, names, lines, x: WORKSHEET.margin + column * (WORKSHEET.columnWidth + WORKSHEET.gutter), top, height, page });
    top -= height;
  }
  return { doc, font, blocks, pages: entries.length ? page + 1 : 0 };
}
export async function generateWorksheetPDF(entries: WorksheetEntry[], now = new Date()) {
  const { doc, font, blocks, pages } = await layoutWorksheet(entries);
  if (!pages) throw new Error("Aucun contact à imprimer.");
  const date = new Intl.DateTimeFormat("fr-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  doc.catalog.getOrCreateViewerPreferences().dict.set(PDFName.of("PrintScaling"), PDFName.of("None"));
  for (let p = 0; p < pages; p++) {
    const sheet = doc.addPage([612, 792]);
    const text = (value: string, x: number, y: number, size: number) => sheet.drawText(value, { x, y, size, font, color: rgb(0, 0, 0) });
    text("ÉQUIPE FORBES · SÉLECTION POSTALE — CONTACTS", 28, 765, 10);
    text(`${date} · ${entries.length} contacts · Page ${p + 1} / ${pages}`, 28, 751, 8);
    text(`Page ${p + 1} sur ${pages} · Document de travail interne`, 28, 22, 8);
    for (const block of blocks.filter(block => block.page === p)) {
      sheet.drawRectangle({ x: block.x, y: block.top - 9, width: 8, height: 8, borderWidth: 0.6, borderColor: rgb(0, 0, 0) });
      block.names.forEach((line, i) => text(line, block.x + 14, block.top - 9 - i * 10.5, 9));
      block.lines.forEach((line, i) => text(line, block.x + 14, block.top - 9 - (block.names.length + i) * 10.5, 8.5));
    }
  }
  return doc.save();
}
