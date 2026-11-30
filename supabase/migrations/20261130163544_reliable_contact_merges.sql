begin;

-- Durable audit and Google cleanup. No existing contact is changed by this migration.
alter table public.contact_merges add column before_snapshot jsonb;
create table public.contact_merge_reconciliations (
 contact_id uuid primary key references public.contacts(id) on delete restrict,
 events jsonb not null default '[]',
 state text not null default 'pending' check(state in ('pending','running','error','synced')),
 lease_token uuid, lease_until timestamptz,
 updated_at timestamptz not null default now()
);
alter table public.contact_merge_reconciliations enable row level security;
revoke all on public.contact_merge_reconciliations from public,anon,authenticated;
grant select on public.contact_merge_reconciliations to authenticated;
grant all on public.contact_merge_reconciliations to service_role;
create policy merge_reconciliation_read on public.contact_merge_reconciliations for select to authenticated
 using(exists(select 1 from public.contacts c where c.id=contact_id and crm_auth.can_access(c.broker::text)));

-- Privileged write is required for immutable follow-up history and private calendar metadata.
-- Only a verified member with access to BOTH contacts and the destination can invoke it.
create function crm_auth.merge_contacts_reliably(
 p_target_id uuid,p_source_id uuid,p_values jsonb,p_addresses jsonb,
 p_target_version timestamptz,p_source_version timestamptz,p_follow_up_date date
) returns public.contacts language plpgsql security definer set search_path='' as $$
declare
 m jsonb; t public.contacts; s public.contacts; result public.contacts;
 snapshot jsonb; rows_json jsonb; addresses jsonb; events jsonb:='[]';
 rel text; col text; r record; existing_event text; event_calendar text;
 kept_event text; kept_broker public.broker_assignment; destination public.broker_assignment;
begin
 m:=crm_auth.member_identity();
 if m is null then raise exception 'MERGE_FORBIDDEN' using errcode='42501'; end if;
 if p_target_id is null or p_source_id is null or p_target_id=p_source_id then raise exception 'MERGE_INVALID'; end if;
 perform id from public.contacts where id in(p_target_id,p_source_id) order by id for update;
 select * into t from public.contacts where id=p_target_id;
 select * into s from public.contacts where id=p_source_id;
 if t.id is null or not crm_auth.can_access(t.broker::text) then raise exception 'MERGE_FORBIDDEN' using errcode='42501'; end if;
 if s.id is null then
   if exists(select 1 from public.contact_merges where merged_into_contact_id=t.id and merged_from->>'id'=p_source_id::text) then return t; end if;
   raise exception 'MERGE_SOURCE_MISSING';
 end if;
 destination:=(p_values->>'broker')::public.broker_assignment;
 if not crm_auth.can_access(s.broker::text) or destination is null or not crm_auth.can_access(destination::text) then raise exception 'MERGE_FORBIDDEN' using errcode='42501'; end if;
 if p_target_version is distinct from t.updated_at or p_source_version is distinct from s.updated_at then raise exception 'MERGE_STALE'; end if;
 if jsonb_typeof(p_addresses) is distinct from 'array' then raise exception 'MERGE_INVALID'; end if;
 if exists(select 1 from public.contact_merge_reconciliations where contact_id in(t.id,s.id) and state<>'synced') then raise exception 'MERGE_GOOGLE_PENDING'; end if;
 -- Never bypass the protection of finalized transactional participants.
 if exists(select 1 from public.transaction_contacts tc join public.transactions tr on tr.id=tc.transaction_id
   where tc.contact_id=s.id and (tr.sale_finalized_at is not null or tr.purchase_finalized_at is not null)) then raise exception 'MERGE_FINALIZED_TRANSACTION'; end if;

 snapshot:=jsonb_build_object('target',to_jsonb(t),'source',to_jsonb(s),'relations','{}'::jsonb);
 foreach rel in array array['client_notes','transaction_contacts','listing_contacts','custom_email_campaign_contacts',
 'automatic_email_deliveries','custom_email_manual_deliveries','contact_addresses','contact_birthday_calendar_events',
 'contact_mortgage_renewal_calendar_events','contact_birthday_greetings','purchase_anniversary_greetings',
 'google_drive_entity_links','pipeline_history','contact_follow_up_completions','contact_merges'] loop
   col:=case when rel='contact_merges' then 'merged_into_contact_id' else 'contact_id' end;
   execute format('select coalesce(jsonb_agg(to_jsonb(x)),''[]''::jsonb) from public.%I x where %I in ($1,$2)',rel,col)
     into rows_json using t.id,s.id;
   snapshot:=jsonb_set(snapshot,array['relations',rel],rows_json);
 end loop;

 -- Preserve all addresses even when the browser supplied only the edited primary address.
 addresses:=p_addresses;
 select addresses || coalesce(jsonb_agg(to_jsonb(a)||jsonb_build_object('is_primary',false,'label',case when a.is_primary then 'Ancienne adresse' else a.label end)),'[]'::jsonb)
 into addresses from public.contact_addresses a where contact_id in(t.id,s.id);
 addresses:=addresses || jsonb_build_array(to_jsonb(t)||'{"is_primary":false,"label":"Ancienne adresse"}'::jsonb,
   to_jsonb(s)||'{"is_primary":false,"label":"Ancienne adresse"}'::jsonb);

 -- Retain an existing event for the selected date. Persist every obsolete ID before removing its owner.
 if p_follow_up_date is not null then
   if t.next_follow_up_date=p_follow_up_date and t.google_calendar_event_broker=destination then
     kept_event:=t.google_calendar_event_id; kept_broker:=t.google_calendar_event_broker;
   elsif s.next_follow_up_date=p_follow_up_date and s.google_calendar_event_broker=destination then
     kept_event:=s.google_calendar_event_id; kept_broker:=s.google_calendar_event_broker;
   end if;
 end if;
 for r in select google_calendar_event_id as event_id,google_calendar_event_broker as broker from public.contacts where id in(t.id,s.id) loop
   if r.event_id is not null and (r.event_id is distinct from kept_event or r.broker is distinct from kept_broker) then
     select calendar_id into event_calendar from public.google_calendar_connections where broker=r.broker;
     events:=events||jsonb_build_array(jsonb_build_object('eventId',r.event_id,'broker',r.broker,'calendarId',event_calendar));
   end if;
 end loop;
 foreach rel in array array['contact_birthday_calendar_events','contact_mortgage_renewal_calendar_events'] loop
   for r in execute format('select * from public.%I where contact_id=$1',rel) using s.id loop
     execute format('select google_calendar_event_id from public.%I where contact_id=$1 and broker=$2',rel) into existing_event using t.id,r.broker;
     if existing_event is null then
       execute format('insert into public.%I(contact_id,broker,google_calendar_event_id,sync_status) values($1,$2,$3,''pending'') on conflict(contact_id,broker) do update set google_calendar_event_id=excluded.google_calendar_event_id,sync_status=''pending''',rel) using t.id,r.broker,r.google_calendar_event_id;
     elsif r.google_calendar_event_id is not null and r.google_calendar_event_id<>existing_event then
       select calendar_id into event_calendar from public.google_calendar_connections where broker=r.broker;
       events:=events||jsonb_build_array(jsonb_build_object('eventId',r.google_calendar_event_id,'broker',r.broker,'calendarId',event_calendar));
     end if;
   end loop;
 end loop;

 update public.client_notes set contact_id=t.id where contact_id=s.id;
 insert into public.transaction_contacts(transaction_id,contact_id) select transaction_id,t.id from public.transaction_contacts where contact_id=s.id on conflict do nothing;
 delete from public.transaction_contacts where contact_id=s.id;
 insert into public.listing_contacts(listing_id,contact_id,role,created_at) select listing_id,t.id,role,created_at from public.listing_contacts where contact_id=s.id on conflict do nothing;
 delete from public.listing_contacts where contact_id=s.id;
 insert into public.custom_email_campaign_contacts(campaign_id,contact_id,created_at) select campaign_id,t.id,created_at from public.custom_email_campaign_contacts where contact_id=s.id on conflict do nothing;
 delete from public.custom_email_campaign_contacts where contact_id=s.id;
 -- Collapse only identical Drive associations; no Drive API call or file changes.
 delete from public.google_drive_entity_links a using public.google_drive_entity_links b
 where a.contact_id=s.id and b.contact_id=t.id and a.root_id=b.root_id and a.folder_id=b.folder_id;
 update public.google_drive_entity_links set contact_id=t.id where contact_id=s.id;
 update public.automatic_email_deliveries set contact_id=t.id where contact_id=s.id;
 update public.pipeline_history set contact_id=t.id where contact_id=s.id;
 update public.contact_merges set merged_into_contact_id=t.id where merged_into_contact_id=s.id;
 -- Keep immutable history verbatim. Ambiguous duplicate occurrences abort rather than drop an audit.
 begin
   update public.custom_email_manual_deliveries set contact_id=t.id where contact_id=s.id;
   update public.contact_follow_up_completions set contact_id=t.id where contact_id=s.id;
   update public.contact_birthday_greetings set contact_id=t.id where contact_id=s.id;
   update public.purchase_anniversary_greetings set contact_id=t.id where contact_id=s.id;
 exception when unique_violation then raise exception 'MERGE_HISTORY_CONFLICT'; end;

 update public.contacts set first_name=trim(p_values->>'firstName'),last_name=trim(p_values->>'lastName'),
 phone=trim(p_values->>'phone'),email=trim(p_values->>'email'),birth_date=nullif(p_values->>'birthDate','')::date,
 mortgage_renewal_date=nullif(p_values->>'mortgageRenewalDate','')::date,broker=destination,
 client_type=nullif(p_values->>'clientType','')::public.client_type,client_provenance=nullif(p_values->>'clientProvenance',''),
 priority=nullif(p_values->>'priority','')::public.contact_priority,status=(p_values->>'status')::public.contact_status,
 next_follow_up_date=p_follow_up_date,google_calendar_event_id=kept_event,google_calendar_event_broker=kept_broker,
 google_calendar_sync_status='pending',google_calendar_last_error='Fusion enregistrée — réconciliation Google en attente.',
 last_contact_date=greatest(t.last_contact_date,s.last_contact_date,(select max(created_at) from public.client_notes where contact_id=t.id))
 where id=t.id;
 select * into result from public.save_contact_addresses(t.id,addresses);
 insert into public.contact_merges(merged_into_contact_id,merged_from,merged_by_user_id,before_snapshot)
 values(t.id,to_jsonb(s),(m->>'auth_user_id')::uuid,snapshot);
 delete from public.contact_merge_reconciliations where contact_id=s.id;
 insert into public.contact_merge_reconciliations(contact_id,events) values(t.id,events)
 on conflict(contact_id) do update set events=excluded.events,state='pending',lease_token=null,lease_until=null,updated_at=now();
 delete from public.contacts where id=s.id;
 return result;
end; $$;
revoke all on function crm_auth.merge_contacts_reliably(uuid,uuid,jsonb,jsonb,timestamptz,timestamptz,date) from public,anon;
grant execute on function crm_auth.merge_contacts_reliably(uuid,uuid,jsonb,jsonb,timestamptz,timestamptz,date) to authenticated;
create function public.merge_contacts_reliably(p_target_id uuid,p_source_id uuid,p_values jsonb,p_addresses jsonb,p_target_version timestamptz,p_source_version timestamptz,p_follow_up_date date)
returns public.contacts language sql security invoker set search_path='' as $$
 select * from crm_auth.merge_contacts_reliably(p_target_id,p_source_id,p_values,p_addresses,p_target_version,p_source_version,p_follow_up_date);
$$;
revoke all on function public.merge_contacts_reliably(uuid,uuid,jsonb,jsonb,timestamptz,timestamptz,date) from public,anon;
grant execute on function public.merge_contacts_reliably(uuid,uuid,jsonb,jsonb,timestamptz,timestamptz,date) to authenticated;
-- The old existing-contact API must not remain a data-loss path. Draft imports are unchanged.
do $$ declare f record; begin
 for f in select oid::regprocedure as signature from pg_proc where pronamespace='public'::regnamespace and proname in('merge_contacts_with_contact_dates','merge_contacts_with_birthdays') loop
   execute format('revoke execute on function %s from public,anon,authenticated,service_role',f.signature);
 end loop;
end; $$;
commit;
