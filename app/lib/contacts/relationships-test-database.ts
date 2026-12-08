import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
const relation = "33333333-3333-4333-8333-333333333333";
export async function createRelationshipTestDatabase(){
  const db = new PGlite();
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
  await db.exec(readFileSync("supabase/migrations/20261130163544_reliable_contact_merges.sql", "utf8")); await db.exec(readFileSync("supabase/migrations/20261208144605_contact_spouse_relationships.sql", "utf8"));
return db;
}
