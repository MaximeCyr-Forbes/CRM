import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import type { Contact } from "../data/contact-types";
import { worksheetEntries } from "./contact-worksheet";
import { generateWorksheetPDF, layoutWorksheet, WORKSHEET } from "./contact-worksheet-pdf";
const contact = (id: string, changes: Partial<Contact> = {}) => ({ id, firstName: "Émilie", lastName: `D’Amour-${id}`, civicNumber: "123", address: "Rue des Érables", apartment: "312", city: "Ville Exemple", province: "QC", postalCode: "J7N 2R8,", country: "Canada", addresses: [], ...changes }) as Contact;
describe("compact postal worksheet", () => {
  it.each([1, 10, 30, 50, 100, 300, 700])("lays out all %i people once, without overlap or clipping", async count => {
    const entries = worksheetEntries(Array.from({ length: count }, (_, i) => contact(String(i))));
    const { blocks, pages, font } = await layoutWorksheet(entries);
    expect(blocks).toHaveLength(count); expect(new Set(blocks.map(b => b.entry.id)).size).toBe(count);
    for (const block of blocks) {
      expect(block.top - block.height).toBeGreaterThanOrEqual(WORKSHEET.bottom);
      expect(block.top).toBeLessThanOrEqual(WORKSHEET.top);
      for (const line of block.names) expect(font.widthOfTextAtSize(line, 9)).toBeLessThanOrEqual(WORKSHEET.columnWidth - 14);
      for (const line of block.lines) expect(font.widthOfTextAtSize(line, 8.5)).toBeLessThanOrEqual(WORKSHEET.columnWidth - 14);
      const next = blocks[blocks.indexOf(block) + 1];
      if (next?.page === block.page && next.x === block.x) expect(next.top).toBeLessThanOrEqual(block.top - block.height);
    }
    const pdf = await PDFDocument.load(await generateWorksheetPDF(entries, new Date("2026-12-08T15:00:00Z")));
    expect(pdf.getPageCount()).toBe(pages);
    for (const page of pdf.getPages()) expect(page.getSize()).toEqual({ width: 612, height: 792 });
    if (count === 700) expect(pages).toBeLessThanOrEqual(21);
  });
  it("uses primary addresses only and retains each spouse as a separate person", () => {
    const primary = { ...contact("main"), isPrimary: true, label: "Principale" } as unknown as Contact["addresses"][number];
    const a = contact("a", { addresses: [{ ...primary, id: "old", isPrimary: false, address: "HISTORIQUE INTERDITE" }, primary] });
    const entries = worksheetEntries([a, { ...a, id: "b", firstName: "Noël" }]);
    expect(entries).toHaveLength(2); expect(JSON.stringify(entries)).not.toContain("HISTORIQUE");
    expect(entries[0].address[0]).toContain("312-123"); expect(entries[0].address.at(-1)).toContain("J7N 2R8");
    expect(worksheetEntries([contact("c", { addresses: [{ ...primary, isPrimary: false }] })])[0].address).toEqual(["ADRESSE À VÉRIFIER"]);
    expect(worksheetEntries([contact("d", { city: "" })])[0].address).toEqual(["ADRESSE À VÉRIFIER"]);
  });
  it("sorts family name then given name and omits private unrelated fields", () => {
    const result = worksheetEntries([contact("z", { lastName: "Zulu" }), contact("b", { lastName: "Éclair", firstName: "Zoé" }), contact("a", { lastName: "Eclair", firstName: "Anne", email: "secret@example.test" })]);
    expect(result.map(r => r.id)).toEqual(["a", "b", "z"]); expect(JSON.stringify(result)).not.toContain("secret");
  });
  it("wraps long accented and unbroken names without losing characters", async () => {
    const name = "É".repeat(100); const entries = worksheetEntries([contact("long", { firstName: name, lastName: "D’Amour", city: "Saint-Jean-de-la-Ville-Exemple-au-Long-Nom" })]);
    const { blocks } = await layoutWorksheet(entries);
    expect(blocks[0].names.join("").replaceAll(" ", "")).toBe(entries[0].name.replaceAll(" ", ""));
    expect(blocks[0].height).toBeGreaterThan(38.5);
  });
});
