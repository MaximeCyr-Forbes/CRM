import { createHash } from "node:crypto";
import { mapPostalContact } from "./postal-households-server";
import { worksheetEntries } from "./contact-worksheet";
import { supabaseRequestContext } from "./supabase/request-context";
import { listAllSupabaseRows, type SupabaseOrderedRangeQuery } from "./supabase/pagination";

type Row = Record<string, unknown>;
export async function prepareWorksheet(options: { mode: "selected" | "filtered" | "all"; ids: string[] }) {
  const client = supabaseRequestContext.getStore();
  if (!client) throw new Error("WORKSHEET_FORBIDDEN");
  const columns = "id,first_name,last_name,broker,civic_number,address,apartment,city,province,postal_code,country,created_at,updated_at";
  const read = (buildQuery: () => unknown) => listAllSupabaseRows<Row>({ buildQuery: () => buildQuery() as SupabaseOrderedRangeQuery<Row>, orders: [{ column: "id", ascending: true }] });
  let rows: Row[] = [];
  const ids = [...new Set(options.ids)];
  if (options.mode === "all") rows = await read(() => client.from("contacts").select(columns));
  else {
    for (let i = 0; i < ids.length; i += 100) rows.push(...await read(() => client.from("contacts").select(columns).in("id", ids.slice(i, i + 100))));
    const found = new Set(rows.map(row => String(row.id)));
    if (ids.some(id => !found.has(id))) throw new Error("WORKSHEET_FORBIDDEN");
  }
  const addresses = new Map<string, Row[]>();
  const authorizedIds = rows.map(row => String(row.id));
  for (let i = 0; i < authorizedIds.length; i += 100) {
    const batch = await read(() => client.from("contact_addresses").select("*").in("contact_id", authorizedIds.slice(i, i + 100)));
    for (const address of batch) {
      const id = String(address.contact_id);
      addresses.set(id, [...(addresses.get(id) ?? []), address]);
    }
  }
  const entries = worksheetEntries(rows.map(row => mapPostalContact(row, addresses.get(String(row.id)) ?? [])));
  const token = createHash("sha256").update(JSON.stringify(entries)).digest("hex");
  return { entries, count: entries.length, token };
}
