-- Migration 0002: delete joiner updates that were read and are over a year old (TP-070, #122)
-- Paste once into the Supabase SQL editor: staging first, then live.
-- Never edit this file once it's on main: fix a mistake with a new migration.
begin;

do $$ begin
  if exists (select 1 from public.schema_migrations where version = '0002') then
    raise exception 'Migration 0002 is already applied on this project: nothing to do.';
  end if;
  if not exists (select 1 from public.schema_migrations where version = '0001') then
    raise exception 'Apply migration 0001 first: this project is missing it.';
  end if;
end $$;

-- Deletes updates that are both read and more than a year old. Unread ones stay, however old: the
-- joiner hasn't seen them yet. Bookings, receipts and the organizer's feed are never touched.
create or replace function public.clear_old_joiner_updates()
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from public.joiner_activity
   where read_at is not null and created_at < now() - interval '1 year';
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.clear_old_joiner_updates from public, anon, authenticated;

-- Its own daily job (18:17 UTC, 2:17 AM in Manila), apart from expire_holds: that one releases
-- seats every 5 minutes and on page loads, so housekeeping must not slow it down or stop it.
-- Scheduling under the same name replaces the job, so there is only ever one.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is null then
    raise notice 'pg_cron is off, so old joiner updates are kept. Turn it on under Database > Extensions, then run: select cron.schedule(''trailpeak-clear-joiner-updates'', ''17 18 * * *'', ''select public.clear_old_joiner_updates()'');';
  else
    perform cron.schedule('trailpeak-clear-joiner-updates', '17 18 * * *', 'select public.clear_old_joiner_updates()');
  end if;
end $$;

insert into public.schema_migrations (version, note) values ('0002', 'joiner-updates-cleanup');
commit;
