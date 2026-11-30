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
  await db.exec(`create unique index on contact_addresses(contact_id,normalized_key); create unique index on contact_addresses(contact_id) where is_primary;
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
  await db.exec(readFileSync("supabase/migrations/20261130163544_reliable_contact_merges.sql", "utf8"));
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

it("merges names with matching coordinates, keeps apartment and every old address", async () => {
  const result = (await merge()).rows[0].value;
  expect(result.id).toBe(target); expect(result.apartment).toBe("519");
  expect((await inspect("select * from contacts"))).toHaveLength(1);
  expect((await inspect("select * from contact_addresses"))).toHaveLength(3);
  const audit = (await inspect("select * from contact_merges"))[0];
  expect(audit.merged_from.id).toBe(source); expect(audit.before_snapshot.target.id).toBe(target);
  expect(audit.merged_by_user_id).toBe(relation);
});
it("preserves notes, links, email histories, Drive and completed follow-ups", async () => {
  await db.exec(`reset role;
    insert into client_notes(contact_id,content,created_by) values('${target}','Target note','france'),('${source}','Source note','maxime');
    insert into transaction_contacts values('${relation}','${target}'),('${relation}','${source}');
    insert into listing_contacts(listing_id,contact_id,role) values('${relation}','${target}','seller'),('${relation}','${source}','seller');
    insert into custom_email_campaign_contacts(campaign_id,contact_id) values('${relation}','${target}'),('${relation}','${source}');
    insert into contact_follow_up_completions(contact_id,scheduled_version,completed_at) values('${source}','${stamp}',now());
    insert into contact_birthday_greetings(contact_id,occurrence_date,status) values('${source}','2026-01-01','sent');
    insert into purchase_anniversary_greetings(transaction_id,contact_id,occurrence_date,status) values('${relation}','${source}','2026-01-01','sent');
    insert into google_drive_entity_links(root_id,folder_id,contact_id) values('${relation}','folder','${source}');
    insert into automatic_email_deliveries(contact_id) values('${source}');
    insert into custom_email_manual_deliveries(contact_id) values('${source}');
    insert into pipeline_history(contact_id) values('${source}'); set role authenticated;`);
  await merge();
  for (const table of ["transaction_contacts", "listing_contacts", "custom_email_campaign_contacts", "contact_follow_up_completions", "contact_birthday_greetings", "purchase_anniversary_greetings", "google_drive_entity_links", "automatic_email_deliveries", "custom_email_manual_deliveries", "pipeline_history"]) {
    const rows = await inspect(`select * from ${table}`); expect(rows).toHaveLength(1); expect(rows[0].contact_id).toBe(target);
  }
  expect(await inspect("select * from client_notes")).toHaveLength(2);
});
it("persists exact obsolete Google IDs and calendar before deleting source", async () => {
  await db.exec(`reset role; update contacts set google_calendar_event_id='obsolete',google_calendar_event_broker='france' where id='${source}'; set role authenticated;`);
  await merge();
  expect((await inspect("select * from contact_merge_reconciliations"))[0].events).toEqual([{ eventId: "obsolete", broker: "france", calendarId: "calendar-original" }]);
});
it("reuses selected follow-up and orphan birthday ID without creating a duplicate", async () => {
  await db.exec(`reset role; update contacts set next_follow_up_date='2026-12-10',google_calendar_event_id='retained',google_calendar_event_broker='france' where id='${source}';
    insert into contact_birthday_calendar_events values('${source}','france','birthday-existing','synced'); set role authenticated;`);
  expect((await merge()).rows[0].value.google_calendar_event_id).toBe("retained");
  expect((await inspect("select * from contact_merge_reconciliations"))[0].events).toEqual([]);
  expect((await inspect("select * from contact_birthday_calendar_events"))[0].google_calendar_event_id).toBe("birthday-existing");
});
it("is idempotent on double submission or retry after a lost response", async () => {
  await Promise.all([merge(), merge()]); await merge();
  expect(await inspect("select * from contacts")).toHaveLength(1); expect(await inspect("select * from contact_merges")).toHaveLength(1);
});
it("opposite concurrent merges can never delete the surviving principal", async () => {
  const results = await Promise.allSettled([merge(), merge(source, target)]);
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1); expect(await inspect("select * from contacts")).toHaveLength(1);
});
it("rolls everything back on a DB constraint failure", async () => {
  await expect(merge(target, source, { ...values, clientProvenance: "invalid" })).rejects.toThrow();
  expect(await inspect("select * from contacts")).toHaveLength(2); expect(await inspect("select * from contact_merges")).toHaveLength(0);
  expect(await inspect("select * from contact_merge_reconciliations")).toHaveLength(0);
});
it("refuses stale data instead of overwriting a concurrent edit", async () => { await expect(merge(target, source, values, "2026-01-01")).rejects.toThrow("MERGE_STALE"); expect(await inspect("select * from contacts")).toHaveLength(2); });
it("refuses a missing member and unauthorized destination", async () => {
  await db.exec("set test.denied='yes'"); await expect(merge()).rejects.toThrow("MERGE_FORBIDDEN");
  await db.exec("set test.denied='no'; set test.denied_broker='maxime'"); await expect(merge(target, source, { ...values, broker: "maxime" })).rejects.toThrow("MERGE_FORBIDDEN");
});
it("protects finalized transactions with no partial writes", async () => {
  await db.exec(`reset role; insert into transactions values('${relation}',now(),null) on conflict(id) do nothing; insert into transaction_contacts values('${relation}','${source}'); set role authenticated;`);
  await expect(merge()).rejects.toThrow("MERGE_FINALIZED_TRANSACTION"); expect(await inspect("select * from contacts")).toHaveLength(2);
});
it("never deletes overlapping immutable histories", async () => {
  await db.exec(`reset role; insert into contact_birthday_greetings(contact_id,occurrence_date,status) values('${target}','2026-01-01','sent'),('${source}','2026-01-01','sent'); set role authenticated;`);
  await expect(merge()).rejects.toThrow("MERGE_HISTORY_CONFLICT"); expect(await inspect("select * from contact_birthday_greetings")).toHaveLength(2); expect(await inspect("select * from contacts")).toHaveLength(2);
});
