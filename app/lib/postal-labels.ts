import type { Contact, ContactAddressInput } from "../data/contact-types";
import { fallbackAddresses } from "./contact-addresses";

export const LABEL_GRID = { pageWidth: 612, pageHeight: 792, width: 189, height: 72, left: 13.5, top: 36, stepX: 198, stepY: 72, perPage: 30 } as const;
export const MAX_LABELS = 1500;
export type PostalLabel = { contactId: string; lines: string[]; names?: string[]; status: "complete" | "incomplete" | "invalid" | "absent"; issues: string[] };
const provinces: Record<string, string> = {
  QUEBEC: "QC", ONTARIO: "ON", ALBERTA: "AB", "BRITISH COLUMBIA": "BC", "COLOMBIE-BRITANNIQUE": "BC",
  MANITOBA: "MB", "NEW BRUNSWICK": "NB", "NOUVEAU-BRUNSWICK": "NB", "NEWFOUNDLAND AND LABRADOR": "NL", "TERRE-NEUVE-ET-LABRADOR": "NL",
  "NOVA SCOTIA": "NS", "NOUVELLE-ECOSSE": "NS", "NORTHWEST TERRITORIES": "NT", "TERRITOIRES DU NORD-OUEST": "NT",
  NUNAVUT: "NU", "PRINCE EDWARD ISLAND": "PE", "ILE-DU-PRINCE-EDOUARD": "PE", SASKATCHEWAN: "SK", YUKON: "YT",
};
const provinceCodes = new Set("AB BC MB NB NL NS NT NU ON PE QC SK YT".split(" "));
const upper = (value: string) => value.trim().normalize("NFC").replace(/\s+/g, " ").toLocaleUpperCase("fr-CA");
const key = (value: string) => upper(value).normalize("NFD").replace(/[\u0300-\u036f]/g, "");
export function formatCanadianPostalCode(value: string) {
  // Trim display punctuation only at the edges; never repair characters inside a code.
  const compact = value.replace(/^[\s,.;"'“”‘’«»]+|[\s,.;"'“”‘’«»]+$/g, "").replace(/\s/g, "").toUpperCase();
  return /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTVWXYZ]\d[ABCEGHJ-NPRSTVWXYZ]\d$/.test(compact)
    ? `${compact.slice(0, 3)} ${compact.slice(3)}` : null;
}
export const POSTAL_PRIMARY_ONLY = "Seule l’adresse principale peut être utilisée pour l’impression postale.";
export function resolvePrimaryPostalAddress(contact: Contact): { address?: ContactAddressInput; issue?: string; status: PostalLabel["status"] } {
  const choices = fallbackAddresses(contact);
  const primary = choices.filter(address => address.isPrimary);
  if (primary.length > 1) return { status: "invalid", issue: "Plusieurs adresses principales : corrigez la fiche Contact." };
  if (!primary.length) return { status: choices.length ? "incomplete" : "absent", issue: "Adresse principale manquante. Définissez-la dans la fiche Contact." };
  return { address: primary[0], status: "complete" };
}
export function postalAddressChoices(contact: Contact) {
  const { address } = resolvePrimaryPostalAddress(contact);
  return address ? [address] : [];
}
export function formatPostalLabel(contact: Contact, addressId?: string): PostalLabel {
  const resolved = resolvePrimaryPostalAddress(contact);
  const address = resolved.address;
  if (addressId !== undefined && (!address || address.id !== addressId)) throw new Error(POSTAL_PRIMARY_ONLY);
  const result: PostalLabel = { contactId: contact.id, lines: [], status: "complete", issues: [] };
  if (!address) return { ...result, status: resolved.status, issues: [resolved.issue!] };
  const name = upper([contact.firstName, contact.lastName].filter(Boolean).join(" "));
  if (!name) result.issues.push("Nom du contact manquant.");
  const country = upper(address.country);
  const province = provinces[key(address.province)] ?? upper(address.province);
  // A missing country is Canadian only when both province and postal structure support it.
  const postal = formatCanadianPostalCode(address.postalCode);
  const canadian = ["CANADA", "CA", "CAN"].includes(country) || (!country && provinceCodes.has(province) && Boolean(postal));
  if (!country && !canadian) result.issues.push("Pays à préciser.");
  let street = upper(address.address);
  const civic = upper(address.civicNumber);
  const apartment = upper(address.apartment).replace(/^(?:APP(?:ARTEMENT)?\.?|APT\.?|UNIT[EÉ]?|SUITE|#)\s*/i, "");
  if (!street) result.issues.push("Rue ou mode d’acheminement manquant.");
  if (!address.city.trim()) result.issues.push("Ville manquante.");
  if (canadian) {
    if (!address.province.trim()) result.issues.push("Province manquante.");
    else if (!provinceCodes.has(province)) { result.status = "invalid"; result.issues.push("Province canadienne invalide."); }
    if (!address.postalCode.trim()) result.issues.push("Code postal manquant.");
    else if (!postal) { result.status = "invalid"; result.issues.push("Code postal canadien invalide."); }
    if (!civic && !/^\d/.test(street) && !/^(?:CP|CASE POSTALE|PO BOX|RR|GD|POSTE RESTANTE)\b/.test(street)) result.issues.push("Numéro civique ou mode d’acheminement à préciser.");
    street = street.replace(/\bAVENUE\b/g, "AV").replace(/\bBOULEVARD\b/g, "BOUL").replace(/\bCHEMIN\b/g, "CH");
  }
  if (address.apartment.trim() && !apartment) result.issues.push("Numéro d’appartement manquant.");
  const alreadyNumbered = civic && (street === civic || street.startsWith(`${civic} `));
  const streetLine = [alreadyNumbered ? "" : civic, street].filter(Boolean).join(" ");
  result.lines = [name, ...(apartment && !canadian ? [`UNIT ${apartment}`] : []), `${apartment && canadian ? `${apartment}-` : ""}${streetLine}`,
    canadian ? `${upper(address.city)} ${province}  ${postal ?? upper(address.postalCode)}` : [upper(address.city), upper(address.province), upper(address.postalCode)].filter(Boolean).join(" "),
    ...(!canadian && country ? [country] : [])].filter(Boolean);
  if (result.issues.length && result.status === "complete") result.status = "incomplete";
  if (result.issues.length) result.issues.unshift("Adresse principale à compléter.");
  return result;
}
export function labelPosition(index: number) {
  const slot = index % 30;
  return { page: Math.floor(index / 30), slot, x: LABEL_GRID.left + slot % 3 * LABEL_GRID.stepX, y: LABEL_GRID.pageHeight - LABEL_GRID.top - (Math.floor(slot / 3) + 1) * LABEL_GRID.stepY };
}
export function distributeLabels<T>(labels: readonly T[], copies: number, start: number): (T | null)[][] {
  if (!Number.isInteger(copies) || copies < 1 || copies > 30 || !Number.isInteger(start) || start < 1 || start > 30) throw new Error("Choisir de 1 à 30 exemplaires et une position de 1 à 30.");
  if (labels.length * copies > MAX_LABELS) throw new Error(`Maximum ${MAX_LABELS} étiquettes par document. Réduisez la sélection ou les exemplaires.`);
  if (!labels.length) return [];
  const slots: (T | null)[] = Array.from({ length: start - 1 }, () => null);
  for (const label of labels) for (let copy = 0; copy < copies; copy++) slots.push(label);
  while (slots.length % 30) slots.push(null);
  return Array.from({ length: slots.length / 30 }, (_, page) => slots.slice(page * 30, page * 30 + 30));
}
