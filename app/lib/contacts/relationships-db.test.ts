import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, afterAll, expect, it } from "vitest";

let db: PGlite;
const target = "11111111-1111-4111-8111-111111111111", source = "22222222-2222-4222-8222-222222222222", relation = "33333333-3333-4333-8333-333333333333";
const stamp = "2026-11-20T12:00:00Z";
const values = { firstName: "Synthetic", lastName: "Person", phone: "5551234567", email: "qa@example.test", birthDate: "1990-01-01", mortgageRenewalDate: "", broker: "france", clientType: "buyer", clientProvenance: "referral", priority: "warm", status: "active" };
const address = { civic_number: "12", address: "rue Exemple", apartment: "519", city: "Ville Test", province: "QC", postal_code: "A1A1A1", country: "Canada", is_primary: true };
beforeAll(async () => {
  db = new PGlite();
  const schema = readFileSync("supabase/schema.sql", "utf8").replace(/\r\n/g, "\n");
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key);
    create schema crm_auth; grant usage on schema crm_auth to authenticated; create schema extensions;
    create function crm_auth.member_identity() returns jsonb language sql as $$ select case when current_setting('test.denied',true)='yes' then null else '{"auth_user_id":"${relation}"}'::jsonb end $$;
    create function crm_auth.can_access(b text) returns boolean language sql as $$ select b <> coalesce(current_setting('test.denied_broker',true),'none') $$;
    create function public.unaccent(t text) returns text language sql immutable as $$ select t $$;
    insert into auth.users values('${relation}');`);
  await db.exec(schema.slice(schema.indexOf("do $$ begin"), schema.indexOf("create table if not exists public.listings")));
  await db.exec(`grant select on contacts to authenticated; create unique index on contact_addresses(contact_id,normalized_key); create unique index on contact_addresses(contact_id) where is_primary;
    create table transactions(id uuid primary key,sale_finalized_at timestamptz,purchase_finalized_at timestamptz);
    create table transaction_contacts(transaction_id uuid,contact_id uuid references contacts on delete cascade,primary key(transaction_id,contact_id));
    create table listing_contacts(listing_id uuid,contact_id uuid references contacts on delete cascade,role text,created_at timestamptz default now(),primary key(listing_id,contact_id));
    create table custom_email_campaign_contacts(campaign_id uuid,contact_id uuid references contacts on delete cascade,created_at timestamptz default now(),primary key(campaign_id,contact_id));
    create table google_drive_entity_links(id uuid default gen_random_uuid(),root_id uuid,folder_id text,contact_id uuid references contacts on delete cascade,unique(root_id,folder_id,contact_id));
    create table google_calendar_connections(broker broker_assignment,calendar_id text);
    insert into google_calendar_connections values('france','calendar-original');
    create table contact_follow_up_completions(id uuid default gen_random_uuid(),contact_id uuid,scheduled_version timestamptz,completed_at timestamptz,unique(contact_id,scheduled_version));
    create table contact_birthday_greetings(id uuid default gen_random_uuid(),contact_id uuid references contacts on delete cascade,occurrence_date date,status text,unique(contact_id,occurrence_date));
    create table purchase_anniversary_greetings(id uuid default gen_random_uuid(),transaction_id uuid,contact_id uuid references contacts on delete cascade,occurrence_date date,status text,unique(transaction_id,contact_id,occurrence_date));
    create table custom_email_manual_deliveries(id uuid default gen_random_uuid(),contact_id uuid,step_id uuid,unique(step_id,contact_id));
    create table automatic_email_deliveries(id uuid default gen_random_uuid(),contact_id uuid references contacts on delete set null);
    create table pipeline_history(id uuid default gen_random_uuid(),contact_id uuid references contacts on delete cascade);`);
  for (const table of ["contact_birthday_calendar_events", "contact_mortgage_renewal_calendar_events"]) await db.exec(`create table ${table}(contact_id uuid references contacts on delete cascade,broker broker_assignment,google_calendar_event_id text,sync_status calendar_sync_status,primary key(contact_id,broker));`);
  for (const fn of ["normalize_contact_address_part", "normalize_contact_address", "save_contact_addresses"]) {
    const start = schema.indexOf(`create or replace function public.${fn}(`);
    await db.exec(schema.slice(start, schema.indexOf("$$;", schema.indexOf("as $$", start)) + 3));
  }
  const atomic = readFileSync("supabase/migrations/20260825120000_make_contact_writes_atomic.sql", "utf8");
  const updateStart = atomic.indexOf("create or replace function public.update_contact_with_addresses(");
  await db.exec(atomic.slice(updateStart, atomic.indexOf("$$;", atomic.indexOf("as $$", updateStart)) + 3));
  await db.exec(readFileSync("supabase/migrations/20261130163544_reliable_contact_merges.sql", "utf8")); await db.exec(readFileSync("supabase/migrations/20261208142923_contact_spouse_relationships.sql", "utf8"));
}, 30000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`reset role; set test.denied='no'; set test.denied_broker='none'; truncate contacts cascade; truncate contact_follow_up_completions,custom_email_manual_deliveries;
    insert into contacts(id,first_name,last_name,broker,email,phone,updated_at) values('${target}','Synthetic','Person','france','qa@example.test','5551234567','${stamp}'),('${source}','Ms Synthetic','','france','qa@example.test','555-123-4567','${stamp}');`);
  await db.query("select save_contact_addresses($1,$2)", [target, JSON.stringify([{ ...address, apartment: "" }])]);
  await db.query("select save_contact_addresses($1,$2)", [source, JSON.stringify([{ ...address, civic_number: "90", apartment: "12" }])]);
  await db.exec("set role authenticated");
});
const merge = (t = target, s = source, v = values, version = stamp) => db.query<{ value: Record<string, unknown> }>("select to_jsonb(merge_contacts_reliably($1,$2,$3,$4,$5,$6,$7)) value", [t, s, JSON.stringify(v), JSON.stringify([address]), version, stamp, "2026-12-10"]);
const inspect = async (sql: string) => { await db.exec("reset role"); const result = await db.query<any>(sql); await db.exec("set role authenticated"); return result.rows; };

const command = async (id: string, action: string, payload: object) => (await db.query<any>("select contact_relationship_command($1,$2,$3) value", [id, action, JSON.stringify(payload)])).rows[0].value;
const link = () => command(target, "link", { otherId: source });
async function shared(r: any, scope?: string) {
 const rows = await inspect(`select id,updated_at from contacts where id in('${target}','${source}')`);
 return command(target, scope ? "edit" : "share", { id: r.id, version: r.updated_at, contactVersion: rows.find(x => x.id === target).updated_at,
   otherVersion: rows.find(x => x.id === source).updated_at, address: { civic_number: "99", address: "rue Synthétique", apartment: "101", city: "Ville", province: "QC", postal_code: "A1A1A1", country: "Canada" }, ...(scope ? { scope } : {}) });
}
it("creates one reciprocal relation without changing either contact", async () => {
 const before = await inspect("select * from contacts order by id"); const r = await link();
 expect(r.contact_a_id).toBe(target); expect(r.contact_b_id).toBe(source);
 expect(await inspect("select * from contacts order by id")).toEqual(before);
 expect(await inspect("select * from crm_auth.contact_spouse_memberships")).toHaveLength(2);
});
it("is idempotent for double clicks and reverse links", async () => {
 const results = await Promise.all([link(), command(source, "link", { otherId: target }), link()]);
 expect(new Set(results.map(x => x.id)).size).toBe(1);
 expect(await inspect("select * from contact_relationship_events")).toHaveLength(1);
});
it("rejects self, nonexistent, unauthorized and conflicting spouses", async () => {
 await expect(command(target, "link", { otherId: target })).rejects.toThrow("RELATIONSHIP_INVALID");
 await expect(command(target, "link", { otherId: relation })).rejects.toThrow("RELATIONSHIP_FORBIDDEN");
 await db.exec("set test.denied='yes'"); await expect(link()).rejects.toThrow("RELATIONSHIP_FORBIDDEN");
 await db.exec("set test.denied='no'; set test.denied_broker='france'"); await expect(link()).rejects.toThrow("RELATIONSHIP_FORBIDDEN");
 await db.exec(`set test.denied_broker='none'; reset role; insert into contacts(id,first_name,broker) values('${relation}','Third','maxime'); set role authenticated;`);
 await link(); await expect(command(relation, "link", { otherId: target })).rejects.toThrow("RELATIONSHIP_CONFLICT");
 await expect(command(relation, "link", { otherId: source })).rejects.toThrow("RELATIONSHIP_CONFLICT");
});
it("projects a confirmed residence atomically and preserves apartments and every former address", async () => {
 const old = await inspect("select id,created_at,apartment from contact_addresses order by id");
 const r = await shared(await link()); expect(r.shared_address.apartment).toBe("101");
 const all = await inspect("select * from contact_addresses"); expect(all).toHaveLength(4);
 for (const a of old) expect(all).toContainEqual(expect.objectContaining(a));
 expect(all.filter(x => x.is_primary).map(x => x.apartment)).toEqual(["101", "101"]);
});
it("rejects a stale shared move with no partial address update", async () => {
 const r = await link(); const before = await inspect("select * from contact_addresses order by id");
 await expect(command(target, "share", { id: r.id, version: r.updated_at, contactVersion: "2020-01-01", otherVersion: stamp, address: {} })).rejects.toThrow("RELATIONSHIP_STALE");
 expect(await inspect("select * from contact_addresses order by id")).toEqual(before);
});
it("moves both or just one explicitly, leaving individual secondary addresses intact", async () => {
 let r = await shared(await link());
 const before = await inspect(`select * from contacts where id='${source}'`);
 r = await shared(r, "one"); expect(r.shared_address).toBeNull();
 expect(await inspect(`select * from contacts where id='${source}'`)).toEqual(before);
 r = await shared(r, "both"); expect(r.shared_address).not.toBeNull();
});
it("ordinary individual address edits clear the common marker without propagation", async () => {
 await shared(await link());
 await db.exec(`reset role; update contacts set apartment='202' where id='${target}'; set role authenticated;`);
 expect((await inspect("select * from contact_relationships"))[0].shared_address).toBeNull();
 expect((await inspect(`select apartment from contacts where id='${source}'`))[0].apartment).toBe("101");
});
it("unlink is idempotent and relinking never restores an old shared address", async () => {
 const r = await shared(await link()); const before = await inspect("select * from contacts order by id");
 await command(source, "end", { id: r.id, version: r.updated_at }); await command(source, "end", { id: r.id, version: r.updated_at });
 expect(await inspect("select * from contacts order by id")).toEqual(before);
 const next = await link(); expect(next.id).not.toBe(r.id); expect(next.shared_address).toBeNull();
 expect(await inspect("select * from contact_relationships")).toHaveLength(2);
});
it("deleting one person ends the link and preserves the other person", async () => {
 await link(); const before = await inspect(`select * from contacts where id='${source}'`);
 await db.exec(`reset role; delete from contacts where id='${target}'; set role authenticated;`);
 const r = (await inspect("select * from contact_relationships"))[0]; expect(r.status).toBe("ended"); expect(r.contact_a_id).toBeNull();
 expect(await inspect(`select * from contacts where id='${source}'`)).toEqual(before);
});
it("transfers a source spouse on a real atomic merge and preserves history", async () => {
 await db.exec(`reset role; insert into contacts(id,first_name,broker) values('${relation}','Spouse','maxime'); set role authenticated;`);
 const r = await command(source, "link", { otherId: relation }); await merge();
 const transferred = (await inspect(`select * from contact_relationships where id='${r.id}'`))[0];
 expect(transferred.contact_a_id).toBe(target); expect(transferred.contact_b_id).toBe(relation);
 expect(await inspect("select * from contact_relationship_events")).toHaveLength(2);
});
it("rolls back a conflicting spouse merge and keeps both contacts", async () => {
 const fourth = "44444444-4444-4444-8444-444444444444";
 await db.exec(`reset role; insert into contacts(id,first_name,broker) values('${relation}','Third','maxime'),('${fourth}','Fourth','sandrine'); set role authenticated;`);
 await command(target, "link", { otherId: relation }); await command(source, "link", { otherId: fourth });
 await expect(merge()).rejects.toThrow("RELATIONSHIP_CONFLICT");
 expect(await inspect("select * from contacts")).toHaveLength(4); expect(await inspect("select * from contact_merges")).toHaveLength(0);
});
it("never leaves a self relationship when spouses themselves are merged", async () => {
 await link(); await merge(); const r = (await inspect("select * from contact_relationships"))[0]; expect(r.status).toBe("ended");
 expect(await inspect("select * from crm_auth.contact_spouse_memberships")).toHaveLength(0);
});
it("RLS hides links and history when either broker is inaccessible", async () => {
 await link(); expect((await db.query("select * from contact_relationships")).rows).toHaveLength(1);
 await db.exec("set test.denied_broker='france'"); expect((await db.query("select * from contact_relationships")).rows).toHaveLength(0);
 expect((await db.query("select * from contact_relationship_events")).rows).toHaveLength(0);
 await expect(db.exec(`insert into contact_relationships(contact_a_id,contact_b_id) values('${target}','${source}')`)).rejects.toThrow();
});
it("saves the ordinary contact edit AND two addresses in one atomic transaction", async () => {
 const r = await shared(await link()); const rows = await inspect("select id,updated_at from contacts");
 const payload = { id: r.id, version: r.updated_at, contactVersion: rows.find(x => x.id === target).updated_at, otherVersion: rows.find(x => x.id === source).updated_at,
 scope: "both", address: { ...r.shared_address, apartment: "303" }, values: { first_name: "Renamed", broker: "maxime" } };
 await command(target, "edit", payload);
 expect((await inspect(`select first_name,apartment from contacts where id='${target}'`))[0]).toEqual({ first_name: "Renamed", apartment: "303" });
 expect((await inspect(`select apartment from contacts where id='${source}'`))[0].apartment).toBe("303");
});
it("rolls both addresses back if ordinary edited fields are invalid", async () => {
 const r = await link(), rows = await inspect("select id,updated_at from contacts");
 const before = await inspect("select * from contact_addresses order by id");
 await expect(command(target, "edit", { id: r.id, version: r.updated_at, contactVersion: rows.find(x => x.id === target).updated_at, otherVersion: rows.find(x => x.id === source).updated_at,
 scope: "both", address: { civic_number: "90", address: "rue Test", apartment: "505" }, values: { client_provenance: "invalid" } })).rejects.toThrow();
 expect(await inspect("select * from contact_addresses order by id")).toEqual(before);
});
it("retains old address on controlled manager moves, including omitted historical rows", async () => {
 const r = await shared(await link()), rows = await inspect("select id,updated_at from contacts");
 await command(target, "edit", { id: r.id, version: r.updated_at, contactVersion: rows.find(x => x.id === target).updated_at, otherVersion: rows.find(x => x.id === source).updated_at,
 scope: "one", address: { ...r.shared_address, apartment: "404" }, addresses: [{ ...r.shared_address, apartment: "404", is_primary: true }] });
 expect((await inspect(`select * from contact_addresses where contact_id='${target}'`))).toHaveLength(3);
});
it("concurrent competing requests leave at most one active membership per person", async () => {
 await db.exec(`reset role; insert into contacts(id,first_name,broker) values('${relation}','Third','maxime'); set role authenticated;`);
 const results = await Promise.allSettled([link(), command(relation, "link", { otherId: source })]);
 expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
 expect(await inspect("select contact_id from crm_auth.contact_spouse_memberships group by contact_id having count(*)>1")).toHaveLength(0);
});
it("anonymous callers cannot invoke the relationship command or read tables", async () => {
 await db.exec("reset role; set role anon"); await expect(link()).rejects.toThrow(); await expect(db.query("select * from contact_relationships")).rejects.toThrow();
});
