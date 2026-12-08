import { describe, expect, it } from "vitest";
import { PDFDocument, PDFDict, PDFName, StandardFonts } from "pdf-lib";
import type { Contact } from "../data/contact-types";
import { distributeLabels, formatCanadianPostalCode, formatPostalLabel, labelPosition } from "./postal-labels";
import { alignmentLabels, fitLabel, generateLabelsPDF, prepareLabelLayouts } from "./postal-labels-pdf";

const contact = (changes: Partial<Contact> = {}): Contact => ({
  id: "one", firstName: "Émilie", lastName: "François", civicNumber: "811", address: "Avenue Pierre-Dansereau", apartment: "519",
  city: "Terrebonne", province: "Québec", postalCode: "j6y0p1", country: "Canada", addresses: [], ...changes,
} as Contact);
describe("postal address validation", () => {
  it.each(["J7N 2R8", "J7N2R8", "j7n 2r8", "J7N 2R8,", "J7N 2R8.", "J7N 2R8 ;", '\" J7N 2R8, \"', "  J7N\u00a0 2R8  ", "« J7N 2R8, »"])("normalizes harmless postal display punctuation: %s", value => {
    expect(formatCanadianPostalCode(value)).toBe("J7N 2R8");
  });
  it.each(["J7N 2R", "J7N 2R88", "J7O 2R8", "J7N 2D8", "123456", "CODE INCONNU", "J7N,2R8", "J7.N 2R8", "J7N;2R8", "J7N-2R8", "XJ7N2R8", "J7N2R8X", "J7N/2R8"])("does not repair invalid postal codes: %s", value => {
    expect(formatCanadianPostalCode(value)).toBeNull();
  });
  it.each(["Canada", ""])("prints a synthetic trailing-comma address without changing its source (country %s)", async country => {
    const source = contact({ civicNumber: "123", address: "Rue de l’Érable,", apartment: "4", city: "Ville Exemple", postalCode: "J7N 2R8,", country });
    const before = structuredClone(source);
    const label = formatPostalLabel(source);
    expect(label).toMatchObject({ status: "complete", issues: [], lines: ["ÉMILIE FRANÇOIS", "4-123 RUE DE L’ÉRABLE,", "VILLE EXEMPLE QC  J7N 2R8"] });
    expect((await prepareLabelLayouts([label]))[0].error).toBe("");
    expect((await PDFDocument.load(await generateLabelsPDF([label], 1, 1))).getPageCount()).toBe(1);
    expect(source).toEqual(before);
  });
  it("preserves accents and apartments and formats Canadian postal lines", () => {
    expect(formatPostalLabel(contact())).toMatchObject({ status: "complete", lines: ["ÉMILIE FRANÇOIS", "519-811 AV PIERRE-DANSEREAU", "TERREBONNE QC  J6Y 0P1"] });
    expect(formatCanadianPostalCode("j7k 1x8")).toBe("J7K 1X8");
    for (const invalid of ["J6Y-0P1", "J6YOPl", "D1A 1A1", "J6Y 0D1"]) expect(formatCanadianPostalCode(invalid)).toBeNull();
  });
  it("distinguishes absent, incomplete and invalid addresses", () => {
    expect(formatPostalLabel(contact({ civicNumber: "", address: "", apartment: "", city: "", province: "", postalCode: "", country: "" })).status).toBe("absent");
    expect(formatPostalLabel(contact({ city: "" })).status).toBe("incomplete");
    expect(formatPostalLabel(contact({ postalCode: "J6Y OPI" })).status).toBe("invalid");
    expect(formatPostalLabel(contact({ firstName: "", lastName: "" })).issues).toContain("Nom du contact manquant.");
  });
  it("does not choose an old address when primary is missing", () => {
    const a = { ...contact(), id: "old", isPrimary: false, label: "Ancienne adresse" } as unknown as Contact["addresses"][number];
    const c = contact({ addresses: [a] });
    expect(formatPostalLabel(c).status).toBe("incomplete");
    expect(() => formatPostalLabel(c, "old")).toThrow("Seule l’adresse principale");
    expect(() => formatPostalLabel(c, "missing")).toThrow("Seule l’adresse principale");
  });
  it("uses the official primary and does not duplicate the civic number", () => {
    const a = { ...contact(), id: "primary", isPrimary: true, label: "Principale", address: "811 Avenue Pierre-Dansereau" } as unknown as Contact["addresses"][number];
    expect(formatPostalLabel(contact({ addresses: [a] })).lines[1]).toBe("519-811 AV PIERRE-DANSEREAU");
  });
  it("never substitutes a complete historical address for an incomplete primary", () => {
    const old = { ...contact(), id: "old", isPrimary: false, label: "Ancienne adresse" } as unknown as Contact["addresses"][number];
    const main = { ...old, id: "main", isPrimary: true, label: "Principale" as const, city: "", apartment: "312" };
    const c = contact({ addresses: [old, main] });
    expect(formatPostalLabel(c)).toMatchObject({ status: "incomplete", issues: expect.arrayContaining(["Adresse principale à compléter."]) });
    expect(formatPostalLabel(c).lines[1]).toContain("312-");
    expect(() => formatPostalLabel(c, "old")).toThrow("Seule l’adresse principale");
    expect(formatPostalLabel(contact({ addresses: [main, { ...old, isPrimary: true }] }))).toMatchObject({ status: "invalid", lines: [], issues: ["Plusieurs adresses principales : corrigez la fiche Contact."] });
  });
  it("100 contacts and a 30-label PDF use only primary addresses", async () => {
    const labels = Array.from({ length: 100 }, (_, i) => {
      const main = { ...contact(), id: `main-${i}`, isPrimary: true, label: "Principale", address: "Rue Principale" } as unknown as Contact["addresses"][number];
      return formatPostalLabel(contact({ id: String(i), addresses: [{ ...main, id: `old-${i}`, isPrimary: false, address: "Rue Historique" }, main] }));
    });
    expect(labels.every(label => label.status === "complete" && label.lines[1].includes("RUE PRINCIPALE"))).toBe(true);
    expect(JSON.stringify(labels)).not.toContain("HISTORIQUE");
    const pdf = await PDFDocument.load(await generateLabelsPDF(labels.slice(0, 30), 1, 1));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
  });
  it("preserves foreign countries and foreign postal codes", () => {
    const result = formatPostalLabel(contact({ country: "France", postalCode: "75001", province: "", city: "Paris" }));
    expect(result.status).toBe("complete"); expect(result.lines.at(-1)).toBe("FRANCE"); expect(result.lines).toContain("PARIS 75001");
    expect(formatPostalLabel(contact({ country: "", postalCode: "75001", province: "" })).status).toBe("incomplete");
  });
});
describe("physical label pagination", () => {
  it.each([[1, 1], [30, 1], [31, 2], [75, 3]])("distributes %i contacts onto %i pages exactly once", (count, expected) => {
    const ids = Array.from({ length: count }, (_, i) => i);
    const pages = distributeLabels(ids, 1, 1);
    expect(pages).toHaveLength(expected); expect(pages.flat().filter(id => id !== null)).toEqual(ids);
  });
  it("keeps first 19 slots blank and next pages start at one", () => {
    const pages = distributeLabels(Array.from({ length: 31 }, (_, i) => i), 1, 20);
    expect(pages[0].slice(0, 19)).toEqual(Array(19).fill(null)); expect(pages[0][19]).toBe(0); expect(pages[1][0]).toBe(11);
  });
  it("does not deduplicate households and respects copies", () => {
    expect(distributeLabels(["same", "same"], 2, 30).flat().filter(Boolean)).toEqual(Array(4).fill("same"));
    expect(() => distributeLabels([1], 0, 1)).toThrow(); expect(() => distributeLabels(Array(1501).fill(1), 1, 1)).toThrow();
  });
  it("positions the first and last label in the exact Letter grid", () => {
    expect(labelPosition(0)).toEqual({ page: 0, slot: 0, x: 13.5, y: 684 });
    expect(labelPosition(29)).toEqual({ page: 0, slot: 29, x: 409.5, y: 36 });
    expect(labelPosition(30)).toEqual({ page: 1, slot: 0, x: 13.5, y: 684 });
  });
  it("generates multipage Letter PDF and rejects incomplete addresses", async () => {
    const label = formatPostalLabel(contact());
    const bytes = await generateLabelsPDF(Array(31).fill(label), 1, 1);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2); expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect(doc.catalog.getOrCreateViewerPreferences().dict.get(PDFName.of("PrintScaling"))?.toString()).toBe("/None");
    expect(doc.context.enumerateIndirectObjects().some(([, object]) => object instanceof PDFDict && object.has(PDFName.of("FontFile2")))).toBe(true);
    await expect(generateLabelsPDF([formatPostalLabel(contact({ city: "" }))], 1, 1)).rejects.toThrow();
  });
  it.each([1, 7, 30])("keeps the first sheet's unused positions and resumes at one (start %i)", start => {
    const pages = distributeLabels(Array.from({ length: 31 }, (_, i) => i), 1, start);
    expect(pages[0].slice(0, start - 1).every(value => value === null)).toBe(true);
    expect(pages[0][start - 1]).toBe(0); expect(pages[1][0]).toBe(31 - start);
  });
  it("supports French accents and ligatures in the embedded font", async () => {
    const labels = [{ ...alignmentLabels()[0], lines: ["ÉMILIE CŒUR ET NOËL DÉMO", "519-811 RUE FICTIVE", "VILLE EXEMPLE QC  J6Y 0P1"] }];
    expect((await prepareLabelLayouts(labels))[0].error).toBe("");
    expect(await generateLabelsPDF(labels, 1, 1)).toBeInstanceOf(Uint8Array);
  });
  it("fits full text within the padded label and blocks overflow or unsupported glyphs", async () => {
    const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica);
    const label = formatPostalLabel(contact()); const layout = fitLabel(label.lines, font);
    expect(layout.lines.length * layout.lineHeight).toBeLessThanOrEqual(56);
    for (const line of layout.lines) expect(font.widthOfTextAtSize(line, layout.size)).toBeLessThanOrEqual(173);
    expect(() => fitLabel(Array(12).fill("LONG ADDRESS"), font)).toThrow();
    const longCity = fitLabel(["SAINT-LOUIS-DU-HA! HA! QC  J6Y 0P1"], font);
    expect(longCity.lines.some(line => line.includes("J6Y 0P1"))).toBe(true);
    expect((await prepareLabelLayouts([{ ...label, lines: ["测试"] }]))[0].error).toBeTruthy();
    expect((await prepareLabelLayouts(alignmentLabels())).every(item => item.layout)).toBe(true);
  });
});
