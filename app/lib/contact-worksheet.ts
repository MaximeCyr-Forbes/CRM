import type { Contact } from "../data/contact-types";
import { formatPostalLabel } from "./postal-labels";

export type WorksheetEntry = { id: string; name: string; address: string[] };
export function worksheetEntries(contacts: Contact[]): WorksheetEntry[] {
  return [...contacts].sort((a, b) => a.lastName.localeCompare(b.lastName, "fr-CA", { sensitivity: "base" })
    || a.firstName.localeCompare(b.firstName, "fr-CA", { sensitivity: "base" }) || a.id.localeCompare(b.id))
    .map(contact => {
      const label = formatPostalLabel(contact);
      return { id: contact.id, name: [contact.firstName, contact.lastName].filter(Boolean).join(" ").normalize("NFC").toLocaleUpperCase("fr-CA") || "NOM À COMPLÉTER",
        address: label.status === "complete" ? label.lines.slice(1) : ["ADRESSE À VÉRIFIER"] };
    });
}
