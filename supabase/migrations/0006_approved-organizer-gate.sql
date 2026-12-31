-- Migration 0006: Require approved status for organizer authorization (TP-003, #16)
-- Paste once into the Supabase SQL editor: staging first, then live.
-- Never edit this file once it's on main: fix a mistake with a new migration.
begin;

do $$ begin
  if exists (select 1 from public.schema_migrations where version = '0006') then
    raise exception 'Migration 0006 is already applied on this project: nothing to do.';
  end if;
  if not exists (select 1 from public.schema_migrations where version = '0005') then
    raise exception 'Apply migration 0005 first: this project is missing it.';
  end if;
end $$;

-- Role and organizer_status are normally changed together by approve_organizer() and
-- revoke_organizer(). Keep the authorization predicate defensive if an older project
-- contains an inconsistent profile or an owner corrects one in the SQL editor.
create or replace function public.is_organizer()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'organizer'
      and organizer_status = 'approved'
  );
$$;

revoke all on function public.is_organizer from public, anon;
grant execute on function public.is_organizer to anon, authenticated;

insert into public.schema_migrations (version, note) values ('0006', 'approved-organizer-gate');
commit;
