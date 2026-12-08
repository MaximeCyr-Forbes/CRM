import { describe, expect, it } from "vitest";
import { PDFDocument, StandardFonts } from "@cantoo/pdf-lib";
import type { Contact } from "../data/contact-types";
import { relationshipAddressPayload, type SpouseRelationship } from "./contacts/relationships";
import { planPostalHouseholds, type PostalDecision, type PostalOptions } from "./postal-households";
import { distributeLabels } from "./postal-labels";
import { fitLabel, generateLabelsPDF } from "./postal-labels-pdf";

export const postalContact = (id: string, changes: Partial<Contact> = {}): Contact => ({
  id, firstName: "Jean", lastName: "Tremblay", civicNumber: "811", address: "avenue Pierre-Dansereau", apartment: "519", city: "Terrebonne", province: "QC", postalCode: "J6Y 0P1", country: "Canada",
  addresses: [], broker: "maxime", updatedAt: "v1", createdAt: "v1", ...changes,
} as Contact);
const a = postalContact("a"); const b = postalContact("b", { firstName: "Marie", lastName: "Gagnon", broker: "france" });
const relationship = (changes: Partial<SpouseRelationship> = {}): SpouseRelationship => ({ id: "r", contact_a_id: "a", contact_b_id: "b", status: "active", shared_address: relationshipAddressPayload(a), updated_at: "v1", created_at: "v1", ended_at: null, ...changes });
const options = (ids = ["a", "b"], decisions: PostalOptions["decisions"] = {}): PostalOptions => ({ ids, addresses: {}, decisions });
function choose(contacts: Contact[], link: SpouseRelationship, mode: PostalDecision["mode"], ids = ["a", "b"]) {
  const initial = planPostalHouseholds(contacts, [link], options(ids));
  return planPostalHouseholds(contacts, [link], options(ids, { [link.id]: { mode, version: initial.couples[0].version } }));
}
describe("final postal recipients", () => {
  it("does not reuse an officially saved household address after both primaries change", () => {
    const changed = [a, b].map(c => ({ ...c, addresses: [{ ...c, id: `old-${c.id}`, isPrimary: false, label: "Ancienne adresse" }, { ...c, id: `main-${c.id}`, isPrimary: true, label: "Principale", address: "Rue Actuelle" }] } as unknown as Contact));
    const initial = planPostalHouseholds(changed, [relationship()], options());
    expect(initial.pending).toBe(1);
    expect(initial.couples[0].sharedLines).toEqual([]);
    const separate = choose(changed, relationship(), "separate");
    expect(separate.recipients.every(label => label.lines[1].includes("RUE ACTUELLE"))).toBe(true);
    const confirmed = choose(changed, relationship(), "confirm");
    expect(confirmed.recipients[0].lines[1]).toContain("RUE ACTUELLE");
  });
  it("prints an individual once", () => { expect(planPostalHouseholds([a], [], options(["a"])).recipients).toHaveLength(1); });
  it.each([["a"], ["b"], ["a", "b"], ["b", "a"], ["a", "a", "b"]])("groups the canonical pair for selection %j", (...ids) => {
    const plan = planPostalHouseholds([a, b], [relationship()], options(ids));
    expect(plan.recipients).toHaveLength(1); expect(plan.groupedCount).toBe(1);
    expect(plan.recipients[0].lines).toEqual(["JEAN TREMBLAY ET MARIE GAGNON", "519-811 AV PIERRE-DANSEREAU", "TERREBONNE QC  J6Y 0P1"]);
  });
  it("groups across brokers, filters and page boundaries without mutating inputs", () => {
    const contacts = [a, ...Array.from({ length: 80 }, (_, i) => postalContact(`x${i}`)), b];
    const before = JSON.stringify(contacts);
    const plan = planPostalHouseholds(contacts, [relationship()], options(contacts.map(c => c.id)));
    expect(plan.recipients).toHaveLength(81); expect(JSON.stringify(contacts)).toBe(before);
  });
  it("requires confirmation when equal primary addresses have no official shared marker", () => {
    const link = relationship({ shared_address: null });
    const plan = planPostalHouseholds([a, b], [link], options());
    expect(plan.pending).toBe(1); expect(plan.recipients).toHaveLength(0); expect(plan.couples[0].situation).toBe("same");
    expect(choose([a, b], link, "confirm").groupedCount).toBe(1);
  });
  it.each([{ address: "Autre rue" }, { apartment: "520" }])("does not silently choose between different addresses: %j", changes => {
    const other = { ...b, ...changes }; const link = relationship({ shared_address: null });
    const plan = planPostalHouseholds([a, other], [link], options());
    expect(plan.couples[0].situation).toBe("different"); expect(plan.pending).toBe(1);
    expect(choose([a, other], link, "first").recipients[0].lines[1]).toContain("519-811");
    expect(choose([a, other], link, "second").recipients[0].lines[1]).toContain(changes.apartment ?? "AUTRE RUE");
    expect(choose([a, other], link, "separate", ["a"]).recipients).toHaveLength(2);
    expect(choose([a, other], link, "exclude").recipients).toHaveLength(0);
  });
  it("never infers a couple from matching addresses or an ended relationship", () => {
    for (const links of [[], [relationship({ status: "ended" })]]) expect(planPostalHouseholds([a, b], links, options()).recipients).toHaveLength(2);
  });
  it("handles an addressless spouse without fabrication", () => {
    const other = postalContact("b", { ...b, civicNumber: "", address: "", apartment: "", city: "", province: "", postalCode: "", country: "" });
    const link = relationship({ shared_address: null });
    expect(planPostalHouseholds([a, other], [link], options()).pending).toBe(1);
    expect(choose([a, other], link, "second").recipients[0].status).toBe("absent");
    expect(choose([a, other], link, "first").recipients[0].status).toBe("complete");
  });
  it("invalidates address confirmation after a change", () => {
    const link = relationship({ shared_address: null }); const initial = planPostalHouseholds([a, b], [link], options());
    const result = planPostalHouseholds([a, { ...b, apartment: "600" }], [link], options(["a"], { r: { mode: "first", version: initial.couples[0].version } }));
    expect(result.pending).toBe(1); expect(result.recipients).toHaveLength(0);
  });
  it("preserves exclusion and separate-print choices after address updates", () => {
    const link = relationship(); const initial = planPostalHouseholds([a, b], [link], options());
    for (const mode of ["exclude", "separate"] as const) {
      const result = planPostalHouseholds([a, { ...b, apartment: "600" }], [link], options(["a"], { r: { mode, version: initial.couples[0].version } }));
      expect(result.recipients).toHaveLength(mode === "exclude" ? 0 : 2);
    }
  });
  it("does not disclose a missing or inaccessible spouse", () => {
    const plan = planPostalHouseholds([a], [relationship()], options(["a"]));
    expect(plan.couples).toEqual([]); expect(JSON.stringify(plan)).not.toContain("MARIE");
    expect(() => planPostalHouseholds([a], [], options())).toThrow("POSTAL_FORBIDDEN");
  });
  it("blocks conflicting active links and missing names", () => {
    expect(() => planPostalHouseholds([a, b, postalContact("c")], [relationship(), relationship({ id: "r2", contact_b_id: "c" })], options())).toThrow("POSTAL_CONFLICT");
    expect(planPostalHouseholds([a, { ...b, firstName: "", lastName: "" }], [relationship()], options()).recipients[0].status).toBe("incomplete");
  });
  it("100 selected contacts with ten couples produce 90 recipients and three sheets", () => {
    const contacts = Array.from({ length: 100 }, (_, i) => postalContact(String(i)));
    const links = Array.from({ length: 10 }, (_, i) => relationship({ id: `r${i}`, contact_a_id: String(i * 2), contact_b_id: String(i * 2 + 1) }));
    const plan = planPostalHouseholds(contacts, links, options(contacts.map(c => c.id)));
    expect(plan.selectedCount).toBe(100); expect(plan.groupedCount).toBe(10); expect(plan.recipients).toHaveLength(90);
    expect(distributeLabels(plan.recipients, 1, 1)).toHaveLength(3);
  });
  it.each([29, 30])("keeps a couple together after %i individual labels", async count => {
    const singles = Array.from({ length: count }, (_, i) => postalContact(`x${i}`));
    const plan = planPostalHouseholds([...singles, a, b], [relationship()], options([...singles.map(c => c.id), "a", "b"]));
    const pages = distributeLabels(plan.recipients, 1, 1);
    expect(pages[Math.floor(count / 30)][count % 30]?.memberIds).toEqual(["a", "b"]);
    expect(pages.flat().filter(label => label?.grouped)).toHaveLength(1);
    const pdf = await PDFDocument.load(await generateLabelsPDF(plan.recipients, 1, 1));
    expect(pdf.getPageCount()).toBe(Math.ceil((count + 1) / 30));
  });
  it("keeps composed names complete on separate lines or explicitly rejects overflow", async () => {
    const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica);
    const names = ["JEAN-FRANÇOIS TREMBLAY", "MARIE-ÈVE GAGNON"];
    const layout = fitLabel([names.join(" ET "), "519-811 AV PIERRE-DANSEREAU", "TERREBONNE QC  J6Y 0P1"], font, names);
    expect(layout.lines.slice(0, 2)).toEqual(names);
    expect(() => fitLabel([Array(60).fill("LONG").join(" "), "ADRESSE"], font)).toThrow();
  });
});
