-- Migration 0005: a joiner can ask to be told when enough slots reopen on a full date (TP-047, #52)
-- Paste once into the Supabase SQL editor: staging first, then live.
-- Never edit this file once it's on main: fix a mistake with a new migration.
begin;

do $$ begin
  if exists (select 1 from public.schema_migrations where version = '0005') then
    raise exception 'Migration 0005 is already applied on this project: nothing to do.';
  end if;
  if not exists (select 1 from public.schema_migrations where version = '0004') then
    raise exception 'Apply migration 0004 first: this project is missing it.';
  end if;
end $$;

-- One alert per joiner and date, for the group size they asked for. sent_at is set when the update is
-- written, so each alert is sent once. Asking again after that starts a new one.
create table public.slot_alerts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  trip_id text not null references public.trips(id) on delete cascade,
  date date not null,
  size integer not null check (size between 1 and 20),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (user_id, trip_id, date)
);
create index slot_alerts_waiting on public.slot_alerts (trip_id, date) where sent_at is null;
alter table public.slot_alerts enable row level security;
revoke all on public.slot_alerts from public, anon, authenticated;
grant select on public.slot_alerts to authenticated;
create policy "Joiners read their own slot alerts" on public.slot_alerts for select using (user_id = auth.uid());

alter table public.joiner_activity drop constraint joiner_activity_kind_check;
alter table public.joiner_activity add constraint joiner_activity_kind_check
  check (kind in ('dp_recorded', 'expired', 'rebooked', 'released', 'details_overdue', 'cancelled', 'moved', 'date_cancelled', 'slots_open'));

-- Opt in, or change the group size. Never holds a seat.
create function public.set_slot_alert(p_trip text, p_date date, p_size integer) returns public.slot_alerts
  language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); d public.departures; a public.slot_alerts;
begin
  if me is null then raise exception 'Sign in to get an alert.'; end if;
  select x.* into d from public.departures x join public.trips t on t.id = x.trip_id
   where x.trip_id = p_trip and x.date = p_date and t.published and t.status = 'published' and t.organizer_id is not null;
  if not found or d.status <> 'open' or p_date < public.ph_today() then raise exception 'This date isn''t taking bookings, so there''s nothing to wait for.'; end if;
  if p_size is null or p_size < 1 or p_size > least(d.capacity, 20) then raise exception 'Choose a group size this date can fit.'; end if;
  if public.slots_left(p_trip, p_date) >= p_size and not exists (select 1 from public.closure_on(p_trip, p_date)) then
    raise exception 'There are enough slots now. Reload the page to reserve them.';
  end if;
  if (select count(*) from public.slot_alerts where user_id = me and sent_at is null and date >= public.ph_today()
        and (trip_id, date) <> (p_trip, p_date)) >= 20 then
    raise exception 'You already have 20 alerts. Stop one in My trips first.';
  end if;
  insert into public.slot_alerts (user_id, trip_id, date, size) values (me, p_trip, p_date, p_size)
  on conflict (user_id, trip_id, date) do update set size = excluded.size, created_at = now(), sent_at = null
  returning * into a;
  return a;
end $$;

create function public.stop_slot_alert(p_trip text, p_date date) returns void
  language sql security definer set search_path = public as $$
  delete from public.slot_alerts where user_id = auth.uid() and trip_id = p_trip and date = p_date;
$$;

-- Writes one update per alert whose date now has room. It looks at the slots left, not at what freed
-- them, so a cancel, a move, an expired hold, a bigger group or a reopened trail all count.
-- Rows another run is already sending are skipped, so two runs at once can't send twice.
create function public.send_slot_alerts() returns integer language plpgsql security definer set search_path = public as $$
declare a record; n int := 0;
begin
  delete from public.slot_alerts where date < public.ph_today();
  for a in
    select s.*, public.slots_left(s.trip_id, s.date) as free, (select string_agg(m, ' + ') from public.trip_mountains(t.details) m) as title
      from public.slot_alerts s
      join public.trips t on t.id = s.trip_id and t.published and t.status = 'published'
      join public.departures d on d.trip_id = s.trip_id and d.date = s.date and d.status = 'open'
     where s.sent_at is null and public.slots_left(s.trip_id, s.date) >= s.size
       and not exists (select 1 from public.closure_on(s.trip_id, s.date))
     order by s.created_at for update of s skip locked
  loop
    insert into public.joiner_activity (user_id, trip_id, date, kind, summary)
    values (a.user_id, a.trip_id, a.date, 'slots_open',
            'Slots opened on ' || coalesce(a.title, a.trip_id) || ', ' || to_char(a.date, 'Dy, Mon FMDD') || ': ' || a.free || ' left, and you asked for ' || a.size
            || '. This alert doesn''t hold them, so reserve soon.');
    update public.slot_alerts set sent_at = now() where user_id = a.user_id and trip_id = a.trip_id and date = a.date;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.set_slot_alert, public.stop_slot_alert, public.send_slot_alerts from public, anon, authenticated;
grant execute on function public.set_slot_alert, public.stop_slot_alert to authenticated;

-- Its own job every 5 minutes, apart from expire_holds, so an alert can never stop seats being released.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is null then
    raise notice 'pg_cron is off, so slot alerts aren''t sent. Turn it on under Database > Extensions, then run: select cron.schedule(''trailpeak-slot-alerts'', ''*/5 * * * *'', ''select public.send_slot_alerts()'');';
  else
    perform cron.schedule('trailpeak-slot-alerts', '*/5 * * * *', 'select public.send_slot_alerts()');
  end if;
end $$;

insert into public.schema_migrations (version, note) values ('0005', 'slot-alerts');
commit;
