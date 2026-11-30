begin;
-- These unused legacy entry points predate address/history preservation.
do $$ declare f record; begin
 for f in select oid::regprocedure as signature from pg_proc where pronamespace='public'::regnamespace and proname in('merge_contacts','merge_contacts_with_addresses') loop
   execute format('revoke execute on function %s from public,anon,authenticated,service_role',f.signature);
 end loop;
end; $$;
commit;
