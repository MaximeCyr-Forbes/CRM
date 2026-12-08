import type { Contact, ContactAddressInput } from "../data/contact-types";
import { normalizeAddressKey } from "./contact-addresses";
import { formatPostalLabel, postalAddressChoices, resolvePrimaryPostalAddress, type PostalLabel } from "./postal-labels";
import { relationshipAddressFromRow, type SpouseRelationship } from "./contacts/relationships";

export type PostalDecision = { mode: "confirm" | "first" | "second" | "separate" | "exclude"; version: string };
export type PostalOptions = { ids: string[]; addresses: Record<string, string>; decisions: Record<string, PostalDecision> };
export type PostalRecipient = PostalLabel & { memberIds: string[]; names: string[]; grouped: boolean };
export type PostalCouple = {
  id: string; version: string; names: string[]; memberIds: string[];
  firstLines: string[]; secondLines: string[]; sharedLines: string[];
  situation: "confirmed" | "same" | "different"; mode: PostalDecision["mode"] | "pending" | "shared";
};
export type PostalPlan = { recipients: PostalRecipient[]; couples: PostalCouple[]; selectedCount: number; groupedCount: number; excludedIds: string[]; pending: number };

function name(contact: Contact) { return `${contact.firstName.trim()} ${contact.lastName.trim()}`.trim().normalize("NFC").toLocaleUpperCase("fr-CA"); }
function primary(contact: Contact) { return resolvePrimaryPostalAddress(contact).address; }
function individual(contact: Contact, addressId?: string): PostalRecipient {
  return { ...formatPostalLabel(contact, addressId), memberIds: [contact.id], names: [name(contact)], grouped: false };
}
function combined(a: Contact, b: Contact, address: ContactAddressInput | undefined, id: string): PostalRecipient {
  const names = [name(a), name(b)];
  const surrogate = { ...a, addresses: address ? [{ ...address, id: "postal-shared", contactId: a.id, isPrimary: true, createdAt: "", updatedAt: "" }] : [],
    ...(address ?? { civicNumber: "", address: "", apartment: "", city: "", province: "", postalCode: "", country: "" }) };
  const label = formatPostalLabel(surrogate);
  if (names.some(value => !value)) { label.status = "incomplete"; label.issues.push("Le nom de chaque conjoint est requis."); }
  return { ...label, contactId: `couple:${id}`, memberIds: [a.id, b.id], names, grouped: true,
    lines: [names.join(" ET "), ...label.lines.slice(1)] };
}

/** Receives only contacts and explicit relationships already authorized by the server. */
export function planPostalHouseholds(contacts: Contact[], relationships: SpouseRelationship[], options: PostalOptions): PostalPlan {
  const byId = new Map(contacts.map(contact => [contact.id, contact]));
  const selected = [...new Set(options.ids)];
  if (selected.some(id => !byId.has(id))) throw new Error("POSTAL_FORBIDDEN");
  // Validate even overrides for spouses or excluded recipients, using server-authorized records.
  for (const [id, addressId] of Object.entries(options.addresses)) {
    const contact = byId.get(id);
    if (!contact) throw new Error("POSTAL_FORBIDDEN");
    formatPostalLabel(contact, addressId);
  }
  const links = new Map<string, SpouseRelationship>();
  for (const link of relationships) {
    if (link.status !== "active" || !byId.has(link.contact_a_id) || !byId.has(link.contact_b_id) || link.contact_a_id === link.contact_b_id) continue;
    for (const id of [link.contact_a_id, link.contact_b_id]) {
      if (links.has(id) && links.get(id)!.id !== link.id) throw new Error("POSTAL_CONFLICT");
      links.set(id, link);
    }
  }
  const plan: PostalPlan = { recipients: [], couples: [], selectedCount: selected.length, groupedCount: 0, excludedIds: [], pending: 0 };
  const consumed = new Set<string>();
  for (const id of selected) {
    if (consumed.has(id)) continue;
    const contact = byId.get(id)!;
    const link = links.get(id);
    if (!link) { plan.recipients.push(individual(contact, options.addresses[id])); consumed.add(id); continue; }
    // Canonical pair order is independent of selection, pagination, or broker.
    const a = byId.get(link.contact_a_id)!; const b = byId.get(link.contact_b_id)!;
    consumed.add(a.id); consumed.add(b.id);
    const pa = primary(a), pb = primary(b);
    const first = individual(a, options.addresses[a.id]); const second = individual(b, options.addresses[b.id]);
    const candidate = link.shared_address ? { ...relationshipAddressFromRow(link.shared_address), label: "Principale" as const, isPrimary: true } : undefined;
    // A saved household address is not proof that it remains either contact's current primary.
    const shared = candidate && pa && pb && normalizeAddressKey(candidate) === normalizeAddressKey(pa) && normalizeAddressKey(candidate) === normalizeAddressKey(pb) ? candidate : undefined;
    const situation = shared ? "confirmed" : pa && pb && normalizeAddressKey(pa) && normalizeAddressKey(pa) === normalizeAddressKey(pb) ? "same" : "different";
    const version = JSON.stringify([link.id, link.updated_at, link.shared_address, a.updatedAt, b.updatedAt, name(a), name(b), postalAddressChoices(a), postalAddressChoices(b)]);
    const decision = options.decisions[link.id];
    // An old confirmation can never authorize an address that changed in the meantime.
    const mode = decision
      ? decision.mode === "exclude" || decision.mode === "separate" || decision.version === version ? decision.mode : "pending"
      : shared ? "shared" : "pending";
    const couple: PostalCouple = { id: link.id, version, names: [name(a), name(b)], memberIds: [a.id, b.id], firstLines: individual(a).lines, secondLines: individual(b).lines,
      sharedLines: shared ? combined(a, b, shared, link.id).lines : [], situation, mode };
    plan.couples.push(couple);
    if (mode === "exclude") { plan.excludedIds.push(a.id, b.id); continue; }
    if (mode === "separate") { plan.recipients.push(first, second); continue; }
    if (mode === "pending" || (mode === "confirm" && situation !== "same")) { plan.pending++; continue; }
    const address = mode === "shared" ? shared : mode === "second" ? pb : pa;
    plan.recipients.push(combined(a, b, address, link.id)); plan.groupedCount++;
  }
  const members = plan.recipients.flatMap(recipient => recipient.memberIds);
  if (new Set(members).size !== members.length) throw new Error("POSTAL_CONFLICT");
  const accounted = new Set([...members, ...plan.excludedIds, ...plan.couples.filter(couple => couple.mode === "pending" || (couple.mode === "confirm" && couple.situation !== "same")).flatMap(couple => couple.memberIds)]);
  if (selected.some(id => !accounted.has(id))) throw new Error("POSTAL_CONFLICT");
  return plan;
}
