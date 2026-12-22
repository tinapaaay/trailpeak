-- Migration 0003: closed mountains block new bookings and flag existing dates (TP-041, #46, ADR-019)
-- Paste once into the Supabase SQL editor: staging first, then live.
-- Never edit this file once it's on main: fix a mistake with a new migration.
begin;

do $$ begin
  if exists (select 1 from public.schema_migrations where version = '0003') then
    raise exception 'Migration 0003 is already applied on this project: nothing to do.';
  end if;
  if not exists (select 1 from public.schema_migrations where version = '0002') then
    raise exception 'Apply migration 0002 first: this project is missing it.';
  end if;
end $$;

-- One row per closure, kept for good. Reopening fills in the reopened_ columns and never changes
-- what was recorded before. No policies and no grants: only the SQL editor reads or writes it,
-- through close_mountain() and reopen_mountain(). Pages get closed_departures(), without names.
create table public.mountain_closures (
  id            bigint generated always as identity primary key,
  mountain      text not null,
  starts_on     date not null,
  ends_on       date,                         -- last closed day; null: until further notice
  source        text not null,                -- where the closure was announced
  reason        text,
  checked_at    timestamptz not null default now(),
  recorded_by   text not null,
  recorded_at   timestamptz not null default now(),
  reopened_from date,                         -- first open day again; null: not reopened early
  reopen_source text,
  reopened_by   text,
  reopened_at   timestamptz,
  constraint mountain_closures_dates check (ends_on is null or ends_on >= starts_on)
);
alter table public.mountain_closures enable row level security;
revoke all on public.mountain_closures from public, anon, authenticated;

-- "Mt. Pulag", "Mount Pulag" and "PULAG" are the same mountain.
create function public.mountain_key(p_name text) returns text language sql immutable set search_path = public as $$
  select trim(regexp_replace(trim(regexp_replace(lower(coalesce(p_name, '')), '[^[:alnum:]]+', ' ', 'g')), '^(mt|mount)( |$)', ''));
$$;

-- Closing a mountain closes every trail on it ("Mt. Pulag" covers "Mt. Pulag via Akiki"); closing
-- one trail leaves the others open. Anything else must match by name, so a closure on Mt. Banahaw
-- can't close Mt. Banahaw de Lucban by accident.
create function public.closure_covers(p_closed text, p_title text) returns boolean language sql immutable set search_path = public as $$
  select public.mountain_key(p_title) = public.mountain_key(p_closed)
      or starts_with(public.mountain_key(p_title), public.mountain_key(p_closed) || ' via ');
$$;

-- The closure in force for a trip on a date, or no row. The longest one, if several overlap.
create function public.closure_on(p_trip text, p_date date) returns setof public.mountain_closures
language sql stable security definer set search_path = public as $$
  select c.* from public.mountain_closures c join public.trips t on t.id = p_trip
   where public.closure_covers(c.mountain, t.details ->> 'title')
     and p_date >= c.starts_on and (c.ends_on is null or p_date <= c.ends_on)
     and (c.reopened_from is null or p_date < c.reopened_from)
   order by least(c.ends_on, c.reopened_from - 1) desc nulls first, c.id desc
   limit 1;
$$;

-- Every way of taking seats ends in one of these two tables (reserve, move, rebook, outside
-- bookings), so the rule sits here once instead of in each function. Seat counting is unchanged.
-- Only changes that add people to a date are refused: cancelling, moving away, shrinking a group,
-- recording a DP and editing names still work on a closed date.
create function public.guard_mountain_closure() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.mountain_closures;
begin
  if new.status <> 'confirmed' then return new; end if;
  if tg_op = 'UPDATE' and new.date = old.date and new.trip_id = old.trip_id and new.size <= old.size and old.status = 'confirmed' then
    return new;
  end if;
  select * into c from public.closure_on(new.trip_id, new.date);
  if found then
    raise exception '% is closed on % (source: %), so no one can be added to this date.',
      c.mountain, to_char(new.date, 'Dy, Mon FMDD'), c.source;
  end if;
  return new;
end $$;
create trigger guard_mountain_closure before insert or update on public.bookings
  for each row execute function public.guard_mountain_closure();
create trigger guard_mountain_closure before insert or update on public.outside_bookings
  for each row execute function public.guard_mountain_closure();

-- What pages show: upcoming dates on a closed mountain, for the same trips all_slots() lists.
-- Never who recorded the closure.
create function public.closed_departures()
returns table (trip_id text, date date, mountain text, closed_until date, source text, reason text, checked_at timestamptz)
language sql stable security definer set search_path = public as $$
  select d.trip_id, d.date, c.mountain, least(c.ends_on, c.reopened_from - 1), c.source, c.reason, c.checked_at
    from public.departures d join public.trips t on t.id = d.trip_id
    cross join lateral public.closure_on(d.trip_id, d.date) c
   where d.date >= public.ph_today() and d.status <> 'cancelled'
     and ((t.published and t.status = 'published') or t.organizer_id = auth.uid() or public.has_booking_on(t.id));
$$;

alter table public.organizer_activity drop constraint organizer_activity_kind_check;
alter table public.organizer_activity add constraint organizer_activity_kind_check
  check (kind in ('booked', 'cancelled', 'moved', 'dp_sent', 'reminder', 'expired', 'rebooked', 'details_overdue', 'released', 'trail_closed', 'trail_reopened'));

-- Record a closure. Shows every upcoming date it touches, and trips with a similar name that it
-- does NOT close, so a spelling that slipped through is visible straight away.
create function public.close_mountain(p_mountain text, p_from date, p_until date, p_source text, p_approver text,
  p_reason text default null, p_checked_at timestamptz default now())
returns table (result text, trip text, organizer text, date date, joiners int)
language plpgsql security definer set search_path = public as $$
declare c public.mountain_closures; k text := public.mountain_key(p_mountain);
begin
  if k = '' then raise exception 'Name the mountain, for example ''Mt. Pulag''.'; end if;
  if p_from is null then raise exception 'Add the first closed day (p_from).'; end if;
  if p_until < p_from then raise exception 'The last closed day is before the first one.'; end if;
  if coalesce(trim(p_source), '') = '' then raise exception 'Say where the closure was announced (p_source), for example ''Mt. Pulag NP Facebook page''.'; end if;
  if coalesce(trim(p_approver), '') = '' then raise exception 'Add p_approver => ''your name'' so the closure is on record.'; end if;
  if p_checked_at is null or p_checked_at > now() then raise exception 'The check time can''t be empty or in the future.'; end if;
  insert into public.mountain_closures (mountain, starts_on, ends_on, source, reason, checked_at, recorded_by)
  values (left(trim(p_mountain), 100), p_from, p_until, left(trim(p_source), 200), nullif(left(trim(coalesce(p_reason, '')), 200), ''), p_checked_at, left(trim(p_approver), 80))
  returning * into c;
  -- Wait for any booking being made right now on these dates (ADR-009 locks the date first), so it
  -- is counted below; one that starts after this waits for the closure and is refused.
  perform 1 from public.departures d join public.trips t on t.id = d.trip_id
    where public.closure_covers(c.mountain, t.details ->> 'title') and d.date >= p_from and (p_until is null or d.date <= p_until)
    order by d.trip_id, d.date for update of d;
  insert into public.organizer_activity (organizer_id, trip_id, date, kind, summary)
  select t.organizer_id, t.id, d.date, 'trail_closed',
         c.mountain || ' is closed on ' || to_char(d.date, 'Dy, Mon FMDD') || ' (source: ' || c.source || '). New bookings are blocked.'
         || case when public.seats_taken(t.id, d.date) > 0 then ' People are booked: cancel the date for weather, or wait if it may reopen.' else '' end
    from public.departures d join public.trips t on t.id = d.trip_id
   where t.organizer_id is not null and d.status <> 'cancelled' and d.date >= public.ph_today()
     and exists (select 1 from public.closure_on(t.id, d.date) x where x.id = c.id);
  return query
    select case when public.closure_covers(c.mountain, t.details ->> 'title') then 'closed' else 'similar name, NOT closed' end,
           t.details ->> 'title', t.org_name, d.date, public.seats_taken(t.id, d.date)
      from public.departures d join public.trips t on t.id = d.trip_id
     where t.organizer_id is not null and d.status <> 'cancelled' and d.date >= greatest(p_from, public.ph_today()) and (p_until is null or d.date <= p_until)
       and (public.closure_covers(c.mountain, t.details ->> 'title')
         or ' ' || public.mountain_key(t.details ->> 'title') || ' ' like '% ' || split_part(k, ' ', 1) || ' %')
     order by 1, 4, 2;
end $$;

-- Open again from a day (today unless given). The closure stays on record.
create function public.reopen_mountain(p_closure bigint, p_source text, p_approver text, p_from date default null)
returns public.mountain_closures language plpgsql security definer set search_path = public as $$
declare c public.mountain_closures; f date := coalesce(p_from, public.ph_today());
begin
  if coalesce(trim(p_source), '') = '' then raise exception 'Say where the reopening was announced (p_source).'; end if;
  if coalesce(trim(p_approver), '') = '' then raise exception 'Add p_approver => ''your name'' so the reopening is on record.'; end if;
  select * into c from public.mountain_closures where id = p_closure for update;
  if not found then raise exception 'No closure with id %. See: select * from mountain_closures;', p_closure; end if;
  if c.reopened_from is not null then raise exception 'Closure % was already reopened from %. If the mountain closed again, record a new closure.', c.id, c.reopened_from; end if;
  if c.ends_on < f then raise exception 'Closure % already ends on %, before that day.', c.id, c.ends_on; end if;
  -- Dates shut before the change; the ones no longer shut after it are what this reopens.
  create temp table reopening on commit drop as
    select d.trip_id, d.date from public.departures d
     where d.date >= greatest(f, public.ph_today()) and d.status <> 'cancelled'
       and exists (select 1 from public.closure_on(d.trip_id, d.date));
  update public.mountain_closures set reopened_from = f, reopen_source = left(trim(p_source), 200), reopened_by = left(trim(p_approver), 80), reopened_at = now()
   where id = c.id returning * into c;
  insert into public.organizer_activity (organizer_id, trip_id, date, kind, summary)
  select t.organizer_id, t.id, r.date, 'trail_reopened',
         c.mountain || ' is open again on ' || to_char(r.date, 'Dy, Mon FMDD') || ' (source: ' || c.reopen_source || '). Joiners can book this date if you have it open.'
    from reopening r join public.trips t on t.id = r.trip_id
   where t.organizer_id is not null and not exists (select 1 from public.closure_on(r.trip_id, r.date));
  drop table reopening;
  return c;
end $$;

revoke all on function public.mountain_key, public.closure_covers, public.closure_on, public.guard_mountain_closure,
  public.close_mountain, public.reopen_mountain, public.closed_departures from public, anon, authenticated;
grant execute on function public.closed_departures to anon, authenticated;
grant execute on function public.close_mountain, public.reopen_mountain to service_role;

insert into public.schema_migrations (version, note) values ('0003', 'mountain-closures');
commit;
