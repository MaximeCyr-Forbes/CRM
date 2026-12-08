import { expect, it } from "vitest";
import type { Contact } from "../../data/contact-types";
import { associatedDossiers, sharedAddressSituation, spouseCandidates } from "./relationships";
const address = { civicNumber: "12", address: "rue Exemple", apartment: "101", city: "Ville", province: "QC", postalCode: "A1A1A1", country: "Canada" };
it("compares every residential field including unit and direction", () => {
 expect(sharedAddressSituation(address, { ...address })).toBe("same");
 for (const field of Object.keys(address)) expect(sharedAddressSituation(address, { ...address, [field]: "different" })).toBe("different");
 expect(sharedAddressSituation(address, { ...address, apartment: "202" })).toBe("different");
});
it("distinguishes missing primary addresses without choosing a residence", () => {
 const empty = { ...address, address: "" };
 expect(sharedAddressSituation(empty, empty)).toBe("empty"); expect(sharedAddressSituation(address, empty)).toBe("only-a"); expect(sharedAddressSituation(empty, address)).toBe("only-b");
});
it("normalizes accents, composite names, phone formatting and email, with bounded results", () => {
 const contact = { ...address, id: "b", firstName: "Émilie-Anne", lastName: "Du Pré", phone: "514-555-1234", email: "qa@example.test" } as Contact;
 for (const query of ["emilie anne du pre", "Du Pré", "5145551234", "QA@example.test"]) expect(spouseCandidates([contact], "a", query)).toHaveLength(1);
 expect(spouseCandidates([contact], "b", "Emilie")).toHaveLength(0); expect(spouseCandidates([contact], "a", "other")).toHaveLength(0);
 expect(spouseCandidates(Array.from({ length: 10000 }, (_, n) => ({ ...contact, id: String(n) })), "a", "Emilie")).toHaveLength(30);
});
it("only identifies common dossiers when BOTH contact links really exist", () => {
 const items = [{ id: "one", ids: ["a"] }, { id: "two", ids: ["b"] }, { id: "both", ids: ["a", "b"] }, { id: "unrelated", ids: ["c"] }];
 const result = associatedDossiers(items, "a", "b", x => x.ids);
 expect(result.map(x => x.item.id)).toEqual(["one", "two", "both"]); expect(result.filter(x => x.common).map(x => x.item.id)).toEqual(["both"]);
});
