import { PDFDocument, PDFName, rgb, type PDFFont } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fontData from "../../public/fonts/LiberationSans-Regular.ttf?inline";
import { distributeLabels, LABEL_GRID, labelPosition, type PostalLabel } from "./postal-labels";

export type LabelLayout = { lines: string[]; size: number; lineHeight: number };
// OFL-licensed font bundled locally in both server and lazy preview chunks.
// No request containing contact data and no dependency on installed printer fonts.
const fontBytes = Uint8Array.from(atob(fontData.slice(fontData.indexOf(",") + 1)), character => character.charCodeAt(0));
async function embedPostalFont(doc: PDFDocument) {
  doc.registerFontkit(fontkit);
  return doc.embedFont(fontBytes, { subset: true });
}
export function fitLabel(lines: string[], font: Pick<PDFFont, "getCharacterSet" | "widthOfTextAtSize">, names?: string[]): LabelLayout {
  const supported = new Set(font.getCharacterSet());
  if (lines.some(line => [...line].some(character => !supported.has(character.codePointAt(0)!)))) throw new Error("Caractère non pris en charge par la police : choisir une autre présentation.");
  if (names?.length === 2 && font.widthOfTextAtSize(lines[0], 10) > 173) lines = [...names, ...lines.slice(1)];
  for (const size of [10, 9.5, 9]) {
    const wrapped: string[] = [];
    let tooWide = false;
    for (const source of lines) {
      let line = "";
      // Preserve the postal code's two-space separator when the line fits.
      if (font.widthOfTextAtSize(source, size) <= 173) { wrapped.push(source); continue; }
      for (const word of source.match(/[A-Z]\d[A-Z] \d[A-Z]\d|\S+/g) ?? []) {
        if (font.widthOfTextAtSize(word, size) > 173) { tooWide = true; break; }
        const separator = /^[A-Z]\d[A-Z] \d[A-Z]\d$/.test(word) ? "  " : " ";
        const next = line ? `${line}${separator}${word}` : word;
        if (font.widthOfTextAtSize(next, size) > 173) { wrapped.push(line); line = word; } else line = next;
      }
      if (line) wrapped.push(line);
    }
    if (!tooWide && wrapped.length * size * 1.2 <= 56) return { lines: wrapped, size, lineHeight: size * 1.2 };
  }
  throw new Error("Adresse trop longue : choisissez une autre adresse ou corrigez sa présentation dans la fiche.");
}
export async function prepareLabelLayouts(labels: PostalLabel[]) {
  const doc = await PDFDocument.create();
  const font = await embedPostalFont(doc);
  return labels.map(label => {
    try { return { label, layout: label.status === "complete" ? fitLabel(label.lines, font, label.names) : null, error: "" }; }
    catch (error) { return { label, layout: null, error: error instanceof Error && /encode/i.test(error.message) ? "Caractère non pris en charge par la police : choisir une autre présentation." : (error as Error).message }; }
  });
}
export async function generateLabelsPDF(labels: PostalLabel[], copies: number, start: number, alignment = false) {
  if (labels.some(label => label.status !== "complete")) throw new Error("Excluez ou corrigez les adresses signalées avant de générer le PDF.");
  const pages = distributeLabels(labels, copies, start);
  if (!pages.length) throw new Error("Sélectionnez au moins une adresse valide.");
  const doc = await PDFDocument.create();
  const font = await embedPostalFont(doc);
  doc.catalog.getOrCreateViewerPreferences().dict.set(PDFName.of("PrintScaling"), PDFName.of("None"));
  for (const slots of pages) {
    const page = doc.addPage([LABEL_GRID.pageWidth, LABEL_GRID.pageHeight]);
    slots.forEach((label, slot) => {
      const { x, y } = labelPosition(slot);
      if (alignment) page.drawRectangle({ x, y, width: 189, height: 72, borderWidth: 0.4, borderColor: rgb(0.5, 0.5, 0.5) });
      if (!label) return;
      const layout = fitLabel(label.lines, font, label.names);
      layout.lines.forEach((line, i) => page.drawText(line, { x: x + 8, y: y + 72 - 8 - layout.size - i * layout.lineHeight, size: layout.size, font, color: rgb(0, 0, 0) }));
    });
  }
  return doc.save();
}
export function alignmentLabels(): PostalLabel[] {
  return Array.from({ length: 30 }, (_, index) => ({ contactId: `test-${index}`, status: "complete", issues: [], lines: [`TEST D’ALIGNEMENT ${index + 1}`, "ÉMILIE FRANÇOIS", "519-811 AV PIERRE-DANSEREAU", "TERREBONNE QC  J6Y 0P1"] }));
}
