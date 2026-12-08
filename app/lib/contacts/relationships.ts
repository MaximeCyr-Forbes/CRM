import type { Contact, ContactBroker } from "../../data/contact-types";
import { ADDRESS_FIELDS, normalizeAddressKey, type AddressFields } from "../contact-addresses";
import { normalizeEmail, normalizeName, normalizePhone } from "../contact-normalization";

export type RelationshipContact = AddressFields & Pick<Contact, "id" | "firstName" | "lastName" | "broker" | "updatedAt">;
export type SpouseRelationship = {
 id: string; contact_a_id: string; contact_b_id: string; status: "active" | "ended";
 updated_at: string; created_at: string; ended_at: string | null; shared_address: Record<string, string> | null;
};
export type RelationshipData = {
 relationship: SpouseRelationship | null; contact: RelationshipContact; spouse: RelationshipContact | null;
 history: { id: string; created_at: string; ended_at: string | null }[];
};
export type SharedAddressDecision = { id: string; version: string; contactVersion: string; otherVersion: string; scope: "one" | "both" };
export function relationshipContactName(contact: Pick<RelationshipContact, "firstName" | "lastName">) {
 return `${contact.firstName} ${contact.lastName}`.trim() || "Contact";
}
export const addressColumnNames = ["civic_number", "address", "apartment", "city", "province", "postal_code", "country"] as const;
export function relationshipAddressPayload(address: AddressFields) {
 return Object.fromEntries(ADDRESS_FIELDS.map((field, i) => [addressColumnNames[i], address[field].trim()]));
}
export function relationshipAddressFromRow(row: Record<string, unknown>): AddressFields {
 return Object.fromEntries(ADDRESS_FIELDS.map((field, i) => [field, String(row[addressColumnNames[i]] ?? "")])) as AddressFields;
}
export function relationshipContactFromRow(row: Record<string, unknown>): RelationshipContact {
 return { ...relationshipAddressFromRow(row), id: String(row.id), firstName: String(row.first_name ?? ""), lastName: String(row.last_name ?? ""), broker: row.broker as ContactBroker, updatedAt: String(row.updated_at) };
}
export function sharedAddressSituation(a: AddressFields, b: AddressFields) {
 const presentA = Boolean(a.address.trim()), presentB = Boolean(b.address.trim());
 if (!presentA && !presentB) return "empty";
 if (!presentA) return "only-b";
 if (!presentB) return "only-a";
 return normalizeAddressKey(a) === normalizeAddressKey(b) ? "same" : "different";
}
export function spouseCandidates(contacts: readonly Contact[], currentId: string, query: string) {
 const name = normalizeName(query), email = normalizeEmail(query), phone = normalizePhone(query);
 if (!name && !email) return [];
 return contacts.filter(c => c.id !== currentId && (
   (name && normalizeName(`${c.firstName} ${c.lastName}`).includes(name)) ||
   (email.includes("@") && normalizeEmail(c.email).includes(email)) ||
   (phone.length >= 3 && normalizePhone(c.phone).includes(phone))
 )).slice(0, 30);
}
export function associatedDossiers<T extends { id: string }>(items: readonly T[], a: string, b: string, ids: (item: T) => readonly string[]) {
 return items.filter(item => ids(item).includes(a) || ids(item).includes(b)).map(item => ({
   item, common: ids(item).includes(a) && ids(item).includes(b), contactId: ids(item).includes(a) ? a : b,
 }));
}
export const relationshipMessages: Record<string, string> = {
 RELATIONSHIP_FORBIDDEN: "Ces contacts ne sont pas accessibles.",
 RELATIONSHIP_CONFLICT: "Un contact possède déjà un conjoint actif. Vérifiez les deux fiches.",
 RELATIONSHIP_STALE: "Une fiche ou le lien a changé. Fermez cette fenêtre et vérifiez les données actualisées.",
 RELATIONSHIP_INVALID: "Vérifiez le contact et l’adresse sélectionnés.",
};
