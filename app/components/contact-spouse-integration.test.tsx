// @vitest-environment jsdom
// Full isolated write path: rendered form -> real HTTP handler -> real service -> PostgreSQL RPC.
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createRelationshipTestDatabase } from "../lib/contacts/relationships-test-database";
import { ContactSpouseSection } from "./contact-spouse-section";
import { relationshipContactFromRow } from "../lib/contacts/relationships";
import type { Contact } from "../data/contact-types";
import type { RelationshipData } from "../lib/contacts/relationships";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("../lib/auth/route", () => ({ withCRMIdentity: (handler: unknown) => handler }));
vi.mock("../lib/crm-access", () => ({ requireApiAccess: async () => ({}) }));
vi.mock("../lib/google-calendar/config", () => ({ isSameOriginRequest: () => true }));
vi.mock("../lib/supabase/server", () => ({ getSupabaseAdmin: () => ({ rpc: mocks.rpc }) }));
import { POST } from "../api/contacts/[contactId]/relationships/route";
let db: Awaited<ReturnType<typeof createRelationshipTestDatabase>>;
const a = "11111111-1111-4111-8111-111111111111", b = "22222222-2222-4222-8222-222222222222";
beforeAll(async () => {
 db = await createRelationshipTestDatabase();
 await db.exec(`insert into contacts(id,first_name,last_name,broker,updated_at) values('${a}','Alex','Exemple','france','2026-12-01'),('${b}','Sam','Exemple','maxime','2026-12-01');`);
 await db.query("select save_contact_addresses($1,$2)", [a, JSON.stringify([{ civic_number: "12", address: "rue Synthétique", apartment: "101", city: "Ville Test", is_primary: true }])]);
 mocks.rpc.mockImplementation(async (_name, params) => {
   try { return { data: (await db.query<any>("select contact_relationship_command($1,$2,$3) value", [params.p_contact_id, params.p_action, JSON.stringify(params.p_payload)])).rows[0].value }; }
   catch (error) { return { error }; }
 });
 vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
   if (!url.startsWith("/api/contacts/") || !url.endsWith("/relationships")) throw new Error("External network forbidden in isolated QA");
   return POST(new Request("https://isolated.example.test" + url, init), { params: Promise.resolve({ contactId: url.split("/")[3] }) });
 }));
}, 30000);
afterAll(async () => { cleanup(); vi.unstubAllGlobals(); await db?.close(); });
async function snapshot(id = a) {
 const rows = (await db.query<{value: Record<string, unknown>}>("select to_jsonb(c) value from contacts c order by id")).rows.map(r => r.value);
 const contacts: Contact[] = rows.map(r => ({ ...relationshipContactFromRow(r), phone: "", email: "", addresses: [], birthDate: "", mortgageRenewalDate: "", clientType: null, clientProvenance: null, priority: null, status: "active", source: "manual", lastContactDate: null, nextFollowUpDate: null, googleCalendarEventId: null, googleCalendarEventBroker: null, googleCalendarSyncStatus: "pending", googleCalendarLastError: null, createdAt: "2026-12-01T00:00:00Z" }));
 const links = (await db.query<{value: NonNullable<RelationshipData["relationship"]>}>("select to_jsonb(r) value from contact_relationships r order by created_at desc")).rows.map(r => r.value);
 const relationship = links.find(r => r.status === "active") ?? null;
 const contact = contacts.find(c => c.id === id)!;
 const data: RelationshipData = { contact, relationship, spouse: relationship ? contacts.find(c => c.id !== id)! : null, history: links };
 return { contact, contacts, data, error: "", listings: [], transactions: [] };
}
it("links, reads both sides, shares a residence, refreshes and unlinks without losing addresses", async () => {
 let props = await snapshot();
 const refresh = async () => { props = await snapshot(); view.rerender(<ContactSpouseSection {...props} onRefresh={refresh} />); };
 const view = render(<ContactSpouseSection {...props} onRefresh={refresh} />);
 fireEvent.click(screen.getByText("+ LIER UN CONJOINT")); fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Sam" } });
 fireEvent.click(screen.getByRole("radio")); fireEvent.click(screen.getByText("LIER CES DEUX CONTACTS"));
 await screen.findByText("OUVRIR LA FICHE"); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
 const other = await snapshot(b); expect(other.data.relationship?.id).toBe(props.data.relationship?.id); expect(other.data.spouse?.id).toBe(a);
 fireEvent.click(screen.getByText("GÉRER L’ADRESSE COMMUNE")); fireEvent.click(screen.getByText("Utiliser l’adresse de Alex Exemple"));
 fireEvent.click(screen.getByText("CONFIRMER L’ADRESSE COMMUNE")); await screen.findByText("COMMUNE");
 await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
 expect((await db.query<any>("select apartment from contacts order by id")).rows.map(r => r.apartment)).toEqual(["101", "101"]);
 view.unmount(); const reloaded = await snapshot(b); const second = render(<ContactSpouseSection {...reloaded} onRefresh={async () => {}} />);
 expect(screen.getByText("OUVRIR LA FICHE").getAttribute("href")).toBe(`/contacts/${a}`); expect(screen.getByText("COMMUNE")).toBeTruthy();
 fireEvent.click(screen.getByText("DISSOCIER")); fireEvent.click(screen.getByText("CONFIRMER LA DISSOCIATION"));
 await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
 expect((await snapshot()).data.relationship).toBeNull(); expect((await db.query("select * from contacts")).rows).toHaveLength(2);
 expect((await db.query("select * from contact_addresses")).rows).toHaveLength(2); second.unmount();
});
