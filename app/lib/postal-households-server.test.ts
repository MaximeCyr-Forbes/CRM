import { beforeEach, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withSupabaseClient } from "./supabase/request-context";
import { preparePostalPlan } from "./postal-households-server";

type Row = Record<string, unknown>;
const a = "11111111-1111-4111-8111-111111111111", b = "22222222-2222-4222-8222-222222222222", r = "33333333-3333-4333-8333-333333333333";
let tables: Record<string, Row[]>; let errors: Record<string, unknown>; let reads: string[];
const address = { civic_number: "811", address: "Avenue Pierre-Dansereau", apartment: "519", city: "Terrebonne", province: "QC", postal_code: "J6Y0P1", country: "Canada" };
const client = {
  from(table: string) {
    reads.push(table); const filters: ((row: Row) => boolean)[] = []; let start = 0, end = Infinity;
    const query = {
      select() { return query; },
      in(column: string, values: unknown[]) { filters.push(row => values.includes(row[column])); return query; },
      eq(column: string, value: unknown) { filters.push(row => row[column] === value); return query; },
      or(expression: string) { const ids = [...expression.matchAll(/[0-9a-f]{8}-[0-9a-f-]{27}/g)].map(match => match[0]); filters.push(row => ids.includes(String(row.contact_a_id)) || ids.includes(String(row.contact_b_id))); return query; },
      order() { return query; }, range(from: number, to: number) { start = from; end = to; return query; },
      then(resolve: (result: unknown) => unknown) { return Promise.resolve({ data: (tables[table] ?? []).filter(row => filters.every(filter => filter(row))).slice(start, end + 1), error: errors[table] ?? null }).then(resolve); },
    }; return query;
  },
} as unknown as SupabaseClient;
const prepare = (ids = [a]) => withSupabaseClient(client, () => preparePostalPlan({ ids, addresses: {}, decisions: {} }));
beforeEach(() => {
  errors = {}; reads = [];
  tables = {
    contacts: [{ id: a, first_name: "Jean", last_name: "Tremblay", broker: "maxime", updated_at: "v1", ...address }, { id: b, first_name: "Marie", last_name: "Gagnon", broker: "france", updated_at: "v1", ...address }],
    contact_relationships: [{ id: r, relationship_type: "spouse", status: "active", contact_a_id: a, contact_b_id: b, shared_address: address, updated_at: "v1" }], contact_addresses: [],
  };
});
it("never falls back to infrastructure credentials without a request scope", async () => { await expect(preparePostalPlan({ ids: [a], addresses: {}, decisions: {} })).rejects.toThrow("POSTAL_FORBIDDEN"); expect(reads).toEqual([]); });
it("loads the accessible spouse even when only one partner is selected and performs reads only", async () => {
  const plan = await prepare(); expect(plan.groupedCount).toBe(1); expect(plan.recipients[0].memberIds).toEqual([a, b]);
  expect(new Set(reads)).toEqual(new Set(["contacts", "contact_relationships", "contact_addresses"]));
  expect(JSON.stringify(plan)).not.toMatch(/email|phone|birthDate/);
});
it("does not disclose a spouse filtered out by row-level security", async () => {
  tables.contacts = tables.contacts.slice(0, 1); tables.contact_relationships = [];
  const plan = await prepare(); expect(plan.groupedCount).toBe(0); expect(JSON.stringify(plan)).not.toContain("Marie"); expect(JSON.stringify(plan)).not.toContain(b);
  await expect(prepare([a, b])).rejects.toThrow("POSTAL_FORBIDDEN");
});
it("has future compatibility for a missing relationship table but fails closed on permission errors", async () => {
  errors.contact_relationships = { code: "42P01" }; const plan = await prepare(); expect(plan.relationshipsAvailable).toBe(false); expect(plan.groupedCount).toBe(0);
  errors.contact_relationships = { code: "42501" }; await expect(prepare()).rejects.toEqual({ code: "42501" });
});
it("does not silently fall back to obsolete addresses on a failed address lookup", async () => {
  errors.contact_addresses = { code: "42501" }; await expect(prepare()).rejects.toEqual({ code: "42501" });
});
it("changes the preview fingerprint when the relationship ends or address changes", async () => {
  const initial = await prepare([a, b]); tables.contact_relationships[0].status = "ended";
  const ended = await prepare([a, b]); expect(ended.token).not.toBe(initial.token); expect(ended.recipients).toHaveLength(2);
  tables.contacts[0].apartment = "520"; expect((await prepare([a, b])).token).not.toBe(ended.token);
});
it("uses primary address history rather than an obsolete contact projection", async () => {
  tables.contact_relationships = [];
  tables.contact_addresses = [{ ...address, id: "new", contact_id: a, is_primary: true, apartment: "888", label: "Principale" }, { ...address, id: "old", contact_id: a, is_primary: false }];
  expect((await prepare()).recipients[0].lines[1]).toContain("888-811");
});
it("rejects a historical override loaded from the server even for a grouped spouse", async () => {
  tables.contact_addresses = [{ ...address, id: "main", contact_id: a, is_primary: true }, { ...address, id: "old", contact_id: a, is_primary: false }];
  await expect(withSupabaseClient(client, () => preparePostalPlan({ ids: [a], addresses: { [a]: "old" }, decisions: {} }))).rejects.toThrow("Seule l’adresse principale");
});
