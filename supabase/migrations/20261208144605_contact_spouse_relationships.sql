begin;

-- One canonical pair; memberships enforce exclusivity across BOTH columns.
create table public.contact_relationships (
 id uuid primary key default gen_random_uuid(),
 contact_a_id uuid references public.contacts(id) on delete set null,
 contact_b_id uuid references public.contacts(id) on delete set null,
 relationship_type text not null default 'spouse' check(relationship_type='spouse'),
 status text not null default 'active' check(status in ('active','ended')),
 shared_address jsonb,
 created_at timestamptz not null default now(), created_by uuid references auth.users(id) on delete set null,
 updated_at timestamptz not null default clock_timestamp(),
 ended_at timestamptz, ended_by uuid references auth.users(id) on delete set null,
 check(contact_a_id is null or contact_b_id is null or contact_a_id < contact_b_id),
 check(status <> 'active' or (contact_a_id is not null and contact_b_id is not null)),
 check(shared_address is null or (status='active' and jsonb_typeof(shared_address)='object'))
);
create index contact_relationship_a on public.contact_relationships(contact_a_id);
create index contact_relationship_b on public.contact_relationships(contact_b_id);
create unique index contact_relationship_pair on public.contact_relationships(contact_a_id,contact_b_id) where status='active';
create table crm_auth.contact_spouse_memberships (
 contact_id uuid primary key references public.contacts(id) on delete cascade,
 relationship_id uuid not null references public.contact_relationships(id) on delete cascade deferrable initially deferred
);
create index contact_spouse_membership_relation on crm_auth.contact_spouse_memberships(relationship_id);
create table public.contact_relationship_events (
 id uuid primary key default gen_random_uuid(),
 relationship_id uuid not null references public.contact_relationships(id),
 action text not null, before_state jsonb, after_state jsonb,
 created_at timestamptz not null default clock_timestamp(), actor_id uuid references auth.users(id) on delete set null
);
create index contact_relationship_event_relation on public.contact_relationship_events(relationship_id,created_at);
alter table public.contact_relationships enable row level security;
alter table public.contact_relationship_events enable row level security;
alter table crm_auth.contact_spouse_memberships enable row level security;
revoke all on public.contact_relationships,public.contact_relationship_events,crm_auth.contact_spouse_memberships from public,anon,authenticated,service_role;
grant select on public.contact_relationships,public.contact_relationship_events to authenticated;
create policy contact_relationship_read on public.contact_relationships for select to authenticated using(
 crm_auth.member_identity() is not null
 and (contact_a_id is null or exists(select 1 from public.contacts c where c.id=contact_a_id and crm_auth.can_access(c.broker::text)))
 and (contact_b_id is null or exists(select 1 from public.contacts c where c.id=contact_b_id and crm_auth.can_access(c.broker::text)))
 and (contact_a_id is not null or contact_b_id is not null)
);
create policy contact_relationship_event_read on public.contact_relationship_events for select to authenticated using(
 exists(select 1 from public.contact_relationships r where r.id=relationship_id)
);

create function crm_auth.contact_relationship_audit() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if TG_OP='UPDATE' then
   new.updated_at:=clock_timestamp();
   delete from crm_auth.contact_spouse_memberships where relationship_id=old.id;
 end if;
 if new.status='active' then
   insert into crm_auth.contact_spouse_memberships(contact_id,relationship_id) values(new.contact_a_id,new.id),(new.contact_b_id,new.id);
 end if;
 return new;
end; $$;
create trigger relationship_membership before insert or update on public.contact_relationships for each row execute function crm_auth.contact_relationship_audit();
create function crm_auth.record_contact_relationship_event() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.contact_relationship_events(relationship_id,action,before_state,after_state,actor_id)
 values(new.id,case when TG_OP='INSERT' then 'linked' when old.status='active' and new.status='ended' then 'ended' else 'updated' end,
 case when TG_OP='UPDATE' then to_jsonb(old) end,to_jsonb(new),(crm_auth.member_identity()->>'auth_user_id')::uuid);
 return new;
end; $$;
create trigger relationship_event after insert or update on public.contact_relationships for each row execute function crm_auth.record_contact_relationship_event();

create function crm_auth.relationship_address_key(a jsonb) returns text language sql immutable set search_path='' as $$
 select public.normalize_contact_address(a->>'civic_number',a->>'address',a->>'apartment',a->>'city',a->>'province',a->>'postal_code',a->>'country');
$$;

-- All ordinary edits invalidate a mismatched shared marker; they NEVER propagate.
create function crm_auth.contact_shared_address_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if crm_auth.relationship_address_key(to_jsonb(old)) is distinct from crm_auth.relationship_address_key(to_jsonb(new)) then
   update public.contact_relationships set shared_address=null
   where status='active' and shared_address is not null and new.id in(contact_a_id,contact_b_id)
     and crm_auth.relationship_address_key(shared_address) is distinct from crm_auth.relationship_address_key(to_jsonb(new));
 end if;
 return new;
end; $$;
create trigger contact_shared_address_changed before update of civic_number,address,apartment,city,province,postal_code,country on public.contacts
 for each row execute function crm_auth.contact_shared_address_changed();

-- Merge writes its audit before deleting the source. Transfer inside that SAME transaction.
-- A unique membership conflict aborts the entire merge; no arbitrary spouse selection.
create function crm_auth.contact_relationship_before_delete() returns trigger language plpgsql security definer set search_path='' as $$
declare survivor uuid; r public.contact_relationships; other_id uuid;
begin
 select merged_into_contact_id into survivor from public.contact_merges
 where merged_from->>'id'=old.id::text order by merged_at desc limit 1;
 for r in select * from public.contact_relationships where old.id in(contact_a_id,contact_b_id) order by id for update loop
   other_id:=case when r.contact_a_id=old.id then r.contact_b_id else r.contact_a_id end;
   if survivor is not null and other_id is not null and survivor<>other_id then
     if not crm_auth.can_access((select broker::text from public.contacts where id=other_id)) then raise exception 'RELATIONSHIP_FORBIDDEN' using errcode='42501'; end if;
     begin
       update public.contact_relationships set contact_a_id=least(survivor,other_id),contact_b_id=greatest(survivor,other_id),shared_address=null where id=r.id;
     exception when unique_violation then raise exception 'RELATIONSHIP_CONFLICT'; end;
   else
     update public.contact_relationships set status='ended',shared_address=null,ended_at=coalesce(ended_at,clock_timestamp()),
       ended_by=coalesce(ended_by,(crm_auth.member_identity()->>'auth_user_id')::uuid) where id=r.id;
   end if;
 end loop;
 return old;
end; $$;
create trigger contact_relationship_before_delete before delete on public.contacts for each row execute function crm_auth.contact_relationship_before_delete();

-- A shared move appends former addresses instead of overwriting/deleting history.
create function crm_auth.project_spouse_address(p_contact_id uuid,p_address jsonb) returns void language plpgsql security invoker set search_path='' as $$
declare addresses jsonb;
begin
 select jsonb_build_array(p_address || '{"is_primary":true,"label":"Principale"}'::jsonb)
   || coalesce(jsonb_agg(to_jsonb(a)||jsonb_build_object('is_primary',false,'label',case when a.is_primary then 'Ancienne adresse' else a.label end)),'[]'::jsonb)
 into addresses from public.contact_addresses a where contact_id=p_contact_id;
 addresses:=addresses || (select jsonb_build_array(to_jsonb(c)||'{"is_primary":false,"label":"Ancienne adresse"}'::jsonb) from public.contacts c where id=p_contact_id);
 perform public.save_contact_addresses(p_contact_id,addresses);
end; $$;

create function crm_auth.contact_relationship_command(p_contact_id uuid,p_action text,p_payload jsonb)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare m jsonb; r public.contact_relationships; other_id uuid; a public.contacts; b public.contacts;
 address_value jsonb; result public.contacts;
begin
 m:=crm_auth.member_identity();
 if m is null then raise exception 'RELATIONSHIP_FORBIDDEN' using errcode='42501'; end if;
 if p_action='link' then other_id:=(p_payload->>'otherId')::uuid;
 else
   select * into r from public.contact_relationships where id=(p_payload->>'id')::uuid and p_contact_id in(contact_a_id,contact_b_id);
   if r.id is null then raise exception 'RELATIONSHIP_FORBIDDEN' using errcode='42501'; end if;
   other_id:=case when r.contact_a_id=p_contact_id then r.contact_b_id else r.contact_a_id end;
 end if;
 if other_id is null or other_id=p_contact_id then raise exception 'RELATIONSHIP_INVALID'; end if;
 perform id from public.contacts where id in(p_contact_id,other_id) order by id for update;
 select * into a from public.contacts where id=p_contact_id;
 select * into b from public.contacts where id=other_id;
 if a.id is null or b.id is null or not crm_auth.can_access(a.broker::text) or not crm_auth.can_access(b.broker::text)
 then raise exception 'RELATIONSHIP_FORBIDDEN' using errcode='42501'; end if;
 if p_action='link' then
   select * into r from public.contact_relationships where contact_a_id=least(a.id,b.id) and contact_b_id=greatest(a.id,b.id) and status='active';
   if r.id is not null then return to_jsonb(r); end if;
   begin
     insert into public.contact_relationships(contact_a_id,contact_b_id,created_by)
     values(least(a.id,b.id),greatest(a.id,b.id),(m->>'auth_user_id')::uuid) returning * into r;
   exception when unique_violation then raise exception 'RELATIONSHIP_CONFLICT'; end;
   return to_jsonb(r);
 end if;
 select * into r from public.contact_relationships where id=r.id for update;
 if p_action='end' and r.status='ended' then return to_jsonb(r); end if;
 if r.status<>'active' or r.updated_at is distinct from (p_payload->>'version')::timestamptz then raise exception 'RELATIONSHIP_STALE'; end if;
 if p_action='end' then
   update public.contact_relationships set status='ended',shared_address=null,ended_at=clock_timestamp(),ended_by=(m->>'auth_user_id')::uuid where id=r.id returning * into r;
 elsif p_action='distinct' then
   update public.contact_relationships set shared_address=null where id=r.id returning * into r;
 elsif p_action in('share','edit') then
   if a.updated_at is distinct from (p_payload->>'contactVersion')::timestamptz or b.updated_at is distinct from (p_payload->>'otherVersion')::timestamptz then raise exception 'RELATIONSHIP_STALE'; end if;
   address_value:=p_payload->'address';
   if jsonb_typeof(address_value) is distinct from 'object' or coalesce(trim(address_value->>'address'),'')='' then raise exception 'RELATIONSHIP_INVALID'; end if;
   if exists(select 1 from jsonb_each(address_value) v where v.key<>all(array['civic_number','address','apartment','city','province','postal_code','country']) or jsonb_typeof(v.value)<>'string' or length(v.value::text)>1000) then raise exception 'RELATIONSHIP_INVALID'; end if;
   if p_action='edit' and coalesce(p_payload->>'scope','') not in('one','both') then raise exception 'RELATIONSHIP_INVALID'; end if;
   -- Clear first to avoid the individual-edit trigger producing an intermediate audit.
   update public.contact_relationships set shared_address=null where id=r.id;
   perform crm_auth.project_spouse_address(a.id,address_value);
   if p_action='share' or p_payload->>'scope'='both' then
     perform crm_auth.project_spouse_address(b.id,address_value);
     update public.contact_relationships set shared_address=address_value where id=r.id;
   end if;
   -- Optional ordinary fields and address-manager changes are in the SAME transaction.
   if p_action='edit' then
     if p_payload ? 'values' then
       if p_payload->'values' ? 'broker' and not crm_auth.can_access(p_payload#>>'{values,broker}') then raise exception 'RELATIONSHIP_FORBIDDEN' using errcode='42501'; end if;
       select * into result from public.update_contact_with_addresses(a.id,p_payload->'values',null);
     end if;
     if p_payload ? 'addresses' then
       -- Keep every prior address for this controlled move, even if omitted by a stale editor.
       perform public.save_contact_addresses(a.id,(p_payload->'addresses') || (select coalesce(jsonb_agg(to_jsonb(c)||'{"is_primary":false}'::jsonb),'[]') from public.contact_addresses c where contact_id=a.id));
     end if;
   end if;
   select * into r from public.contact_relationships where id=r.id;
 else raise exception 'RELATIONSHIP_INVALID'; end if;
 return to_jsonb(r);
end; $$;
create function public.contact_relationship_command(p_contact_id uuid,p_action text,p_payload jsonb)
 returns jsonb language sql security invoker set search_path='' as $$
 select crm_auth.contact_relationship_command(p_contact_id,p_action,p_payload);
$$;
revoke all on function public.contact_relationship_command(uuid,text,jsonb) from public,anon,service_role;
revoke all on function crm_auth.contact_relationship_command(uuid,text,jsonb) from public,anon,service_role;
grant execute on function public.contact_relationship_command(uuid,text,jsonb),crm_auth.contact_relationship_command(uuid,text,jsonb) to authenticated;
revoke all on function crm_auth.project_spouse_address(uuid,jsonb),crm_auth.contact_relationship_audit(),crm_auth.record_contact_relationship_event(),crm_auth.contact_shared_address_changed(),crm_auth.contact_relationship_before_delete(),crm_auth.relationship_address_key(jsonb) from public,anon,authenticated,service_role;
commit;
