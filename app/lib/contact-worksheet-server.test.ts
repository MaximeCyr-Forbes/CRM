import { beforeEach, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withSupabaseClient } from "./supabase/request-context";
import { prepareWorksheet } from "./contact-worksheet-server";
let rows: Record<string, unknown>[];
let ranges: number[];
const client = { from(table: string) {
  let ids: unknown[] | undefined; let start = 0, end = Infinity;
  const query = { select() { return query; }, in(_column: string, values: unknown[]) { ids = values; return query; }, order() { return query; }, range(a: number, b: number) { start = a; end = b; if (table === "contacts") ranges.push(a); return query; },
    then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: table === "contacts" ? rows.filter(row => !ids || ids.includes(row.id)).slice(start, end + 1) : [], error: null }).then(resolve); } };
  return query;
} } as unknown as SupabaseClient;
beforeEach(() => { ranges = []; rows = Array.from({ length: 700 }, (_, i) => ({ id: String(i), first_name: "Test", last_name: String(i), address: "Rue Synthétique", civic_number: "123", city: "Ville Exemple", province: "QC", postal_code: "J7N 2R8", country: "Canada" })); });
it("loads every authorized contact across Supabase pages, not only the first fifty", async () => {
  const result = await withSupabaseClient(client, () => prepareWorksheet({ mode: "all", ids: ["0"] }));
  expect(result.count).toBe(700); expect(ranges).toEqual([0, 500]); expect(new Set(result.entries.map(e => e.id)).size).toBe(700);
});
it.each(["selected", "filtered"] as const)("loads the exact %s set and refuses revoked IDs", async mode => {
  const ids = Array.from({ length: 50 }, (_, i) => String(i * 2));
  const result = await withSupabaseClient(client, () => prepareWorksheet({ mode, ids })); expect(result.count).toBe(50);
  expect(new Set(result.entries.map(e => e.id))).toEqual(new Set(ids));
  await expect(withSupabaseClient(client, () => prepareWorksheet({ mode, ids: ["unauthorized"] }))).rejects.toThrow("WORKSHEET_FORBIDDEN");
});
it("fails closed without a scoped client and changes token after source changes", async () => {
  await expect(prepareWorksheet({ mode: "all", ids: [] })).rejects.toThrow("WORKSHEET_FORBIDDEN");
  const a = await withSupabaseClient(client, () => prepareWorksheet({ mode: "all", ids: [] })); rows.pop();
  const b = await withSupabaseClient(client, () => prepareWorksheet({ mode: "all", ids: [] })); expect(b.token).not.toBe(a.token);
});
