import { createHash } from "node:crypto";
import type { Contact } from "../data/contact-types";
import { relationshipAddressFromRow, type SpouseRelationship } from "./contacts/relationships";
import { planPostalHouseholds, type PostalOptions } from "./postal-households";
import { supabaseRequestContext } from "./supabase/request-context";
import { listAllSupabaseRows, type SupabaseOrderedRangeQuery } from "./supabase/pagination";

type Row = Record<string, unknown>;
const columns = "id,first_name,last_name,broker,civic_number,address,apartment,city,province,postal_code,country,created_at,updated_at";
function missingTable(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && ["42P01", "PGRST205"].includes(String(error.code)));
}
export function mapPostalContact(row: Row, addresses: Row[]): Contact {
  return {
    ...relationshipAddressFromRow(row), id: String(row.id), firstName: String(row.first_name ?? ""), lastName: String(row.last_name ?? ""),
    broker: row.broker as Contact["broker"], createdAt: String(row.created_at), updatedAt: String(row.updated_at),
    phone: "", email: "", birthDate: "", mortgageRenewalDate: "", clientType: null, clientProvenance: null, priority: null, status: "active", source: "manual",
    lastContactDate: null, nextFollowUpDate: null, googleCalendarEventId: null, googleCalendarEventBroker: null, googleCalendarSyncStatus: "synced", googleCalendarLastError: null,
    addresses: addresses.map(address => ({ ...relationshipAddressFromRow(address), id: String(address.id), contactId: String(address.contact_id),
      isPrimary: address.is_primary === true, label: address.label as Contact["addresses"][number]["label"], createdAt: String(address.created_at), updatedAt: String(address.updated_at) })),
  };
}

/** Read-only. Explicit request scope prevents any service-role/legacy fallback. */
export async function preparePostalPlan(options: PostalOptions) {
  const client = supabaseRequestContext.getStore();
  if (!client) throw new Error("POSTAL_FORBIDDEN");
  const ids = [...new Set(options.ids)];
  const rows: Row[] = [];
  const links = new Map<string, SpouseRelationship>();
  let relationshipsAvailable = true;
  async function loadContacts(batch: string[]) {
    const result = await client!.from("contacts").select(columns).in("id", batch);
    if (result.error) throw result.error;
    return result.data ?? [];
  }
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    rows.push(...await loadContacts(batch));
    if (!relationshipsAvailable) continue;
    try {
      const found = await listAllSupabaseRows<SpouseRelationship>({
        buildQuery: () => client.from("contact_relationships")
          .select("id,contact_a_id,contact_b_id,status,updated_at,created_at,ended_at,shared_address")
          .eq("relationship_type", "spouse").eq("status", "active")
          .or(`contact_a_id.in.(${batch.join(",")}),contact_b_id.in.(${batch.join(",")})`) as unknown as SupabaseOrderedRangeQuery<SpouseRelationship>,
        orders: [{ column: "id", ascending: true }],
      });
      for (const link of found) links.set(link.id, link);
    } catch (error) {
      if (!missingTable(error)) throw error;
      relationshipsAvailable = false; links.clear();
    }
  }
  const authorizedIds = new Set(rows.map(row => String(row.id)));
  // Missing and forbidden IDs deliberately have exactly the same public error.
  if (ids.some(id => !authorizedIds.has(id))) throw new Error("POSTAL_FORBIDDEN");
  const otherIds = [...new Set([...links.values()].flatMap(link => [link.contact_a_id, link.contact_b_id]))].filter(id => !authorizedIds.has(id));
  for (let offset = 0; offset < otherIds.length; offset += 100) rows.push(...await loadContacts(otherIds.slice(offset, offset + 100)));
  const allIds = rows.map(row => String(row.id));
  const addressRows: Row[] = [];
  for (let offset = 0; offset < allIds.length; offset += 100) {
    try {
      addressRows.push(...await listAllSupabaseRows<Row>({
        buildQuery: () => client.from("contact_addresses").select("*").in("contact_id", allIds.slice(offset, offset + 100)) as unknown as SupabaseOrderedRangeQuery<Row>,
        orders: [{ column: "id", ascending: true }],
      }));
    } catch (error) { if (!missingTable(error)) throw error; }
  }
  const addressesByContact = new Map<string, Row[]>();
  for (const row of addressRows) { const id = String(row.contact_id); addressesByContact.set(id, [...(addressesByContact.get(id) ?? []), row]); }
  const contacts = rows.map(row => mapPostalContact(row, addressesByContact.get(String(row.id)) ?? []));
  const plan = planPostalHouseholds(contacts, [...links.values()], options);
  const token = createHash("sha256").update(JSON.stringify({ plan, relationshipsAvailable })).digest("hex");
  return { ...plan, relationshipsAvailable, token };
}
