-- Private to the authenticated CRM server. No automation rules or contact triggers.
create table public.google_review_template (
  singleton boolean primary key default true check (singleton),
  subject text not null check (length(subject) between 1 and 250),
  message text not null check (length(message) between 1 and 10000),
  url text not null,
  version uuid not null default gen_random_uuid(),
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);
create table public.google_review_requests (
  id uuid primary key,
  contact_id uuid not null,
  sender_broker text not null check (sender_broker in ('maxime','france','sandrine')),
  actor_id uuid not null,
  template_version uuid not null,
  status text not null default 'pending' check (status in ('pending','sent','uncertain','failed')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  gmail_message_id text unique,
  check ((status='sent') = (gmail_message_id is not null and sent_at is not null))
);
create index google_review_recent on public.google_review_requests(created_at desc);
create index google_review_contact on public.google_review_requests(contact_id,created_at desc);
create unique index google_review_pending on public.google_review_requests(contact_id) where status in ('pending','uncertain');
alter table public.google_review_template enable row level security;
alter table public.google_review_requests enable row level security;
revoke all on public.google_review_template,public.google_review_requests from public,anon,authenticated;
grant select,insert,update on public.google_review_template,public.google_review_requests to service_role;

-- Serialize confirmations, including attempts from distinct tabs with different IDs.
create function public.reserve_google_review(p_id uuid,p_contact uuid,p_updated timestamptz,
  p_version uuid,p_previous uuid,p_sender text,p_actor uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_contact::text, 701));
  perform 1 from public.contacts where id=p_contact and updated_at is not distinct from p_updated
    and status='active' for share;
  if not found then return false; end if;
  perform 1 from public.google_review_template where version=p_version for share;
  if not found then return false; end if;
  if (select id from public.google_review_requests where contact_id=p_contact
      and status='sent' order by sent_at desc limit 1) is distinct from p_previous then return false; end if;
  insert into public.google_review_requests(id,contact_id,sender_broker,actor_id,template_version)
    values(p_id,p_contact,p_sender,p_actor,p_version) on conflict do nothing;
  return found;
end $$;
revoke all on function public.reserve_google_review(uuid,uuid,timestamptz,uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.reserve_google_review(uuid,uuid,timestamptz,uuid,uuid,text,uuid) to service_role;
