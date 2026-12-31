-- Migration 0004: several mountains on one trip, and optional paid extras on bookings (TP-045, #50)
-- Paste once into the Supabase SQL editor: staging first, then live.
-- Never edit this file once it's on main: fix a mistake with a new migration.
begin;

do $$ begin
  if exists (select 1 from public.schema_migrations where version = '0004') then
    raise exception 'Migration 0004 is already applied on this project: nothing to do.';
  end if;
  if not exists (select 1 from public.schema_migrations where version = '0003') then
    raise exception 'Apply migration 0003 first: this project is missing it.';
  end if;
end $$;

-- Several mountains on one trip. details.title stays the main mountain; details.peaks holds the
-- others: [{"title": "Mt. Talamitam", ...}]. A closure on any of them closes the date (ADR-019).
create function public.trip_mountains(p_details jsonb) returns setof text language sql immutable set search_path = public as $$
  select p_details ->> 'title'
  union all
  select p ->> 'title' from jsonb_array_elements(case when jsonb_typeof(p_details -> 'peaks') = 'array' then p_details -> 'peaks' else '[]'::jsonb end) p
   where coalesce(p ->> 'title', '') <> '';
$$;
create function public.closure_covers_trip(p_closed text, p_details jsonb) returns boolean language sql immutable set search_path = public as $$
  select exists (select 1 from public.trip_mountains(p_details) m where public.closure_covers(p_closed, m));
$$;

-- The same functions as 0003, now asking about every mountain on the trip.
create or replace function public.closure_on(p_trip text, p_date date) RETURNS SETOF public.mountain_closures
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select c.* from public.mountain_closures c join public.trips t on t.id = p_trip
   where public.closure_covers_trip(c.mountain, t.details)
     and p_date >= c.starts_on and (c.ends_on is null or p_date <= c.ends_on)
     and (c.reopened_from is null or p_date < c.reopened_from)
   order by least(c.ends_on, c.reopened_from - 1) desc nulls first, c.id desc
   limit 1;
$$;

create or replace function public.close_mountain(p_mountain text, p_from date, p_until date, p_source text, p_approver text, p_reason text DEFAULT NULL::text, p_checked_at timestamp with time zone DEFAULT now()) RETURNS TABLE(result text, trip text, organizer text, date date, joiners integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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
    where public.closure_covers_trip(c.mountain, t.details) and d.date >= p_from and (p_until is null or d.date <= p_until)
    order by d.trip_id, d.date for update of d;
  insert into public.organizer_activity (organizer_id, trip_id, date, kind, summary)
  select t.organizer_id, t.id, d.date, 'trail_closed',
         c.mountain || ' is closed on ' || to_char(d.date, 'Dy, Mon FMDD') || ' (source: ' || c.source || '). New bookings are blocked.'
         || case when public.seats_taken(t.id, d.date) > 0 then ' People are booked: cancel the date for weather, or wait if it may reopen.' else '' end
    from public.departures d join public.trips t on t.id = d.trip_id
   where t.organizer_id is not null and d.status <> 'cancelled' and d.date >= public.ph_today()
     and exists (select 1 from public.closure_on(t.id, d.date) x where x.id = c.id);
  return query
    select case when public.closure_covers_trip(c.mountain, t.details) then 'closed' else 'similar name, NOT closed' end,
           t.details ->> 'title', t.org_name, d.date, public.seats_taken(t.id, d.date)
      from public.departures d join public.trips t on t.id = d.trip_id
     where t.organizer_id is not null and d.status <> 'cancelled' and d.date >= greatest(p_from, public.ph_today()) and (p_until is null or d.date <= p_until)
       and (public.closure_covers_trip(c.mountain, t.details)
         or exists (select 1 from public.trip_mountains(t.details) m where ' ' || public.mountain_key(m) || ' ' like '% ' || split_part(k, ' ', 1) || ' %'))
     order by 1, 4, 2;
end $$;

-- Optional extras (ADR-022). A trip offers details.extras: [{"name": "Side trip", "price": 300}].
-- A booking keeps its own copy of what was picked and the price then, like dp and balance, so a later
-- edit never changes it. Extras are paid to the organizer on meetup day; they take no seats and
-- don't change the DP.
alter table public.bookings
  add column extras jsonb not null default '[]'::jsonb,
  add column extras_total integer not null default 0 constraint bookings_extras_total_check check (extras_total >= 0);

create function public.extras_sum(p_extras jsonb) returns integer language sql immutable set search_path = public as $$
  select coalesce(sum((x ->> 'price')::int * (x ->> 'qty')::int), 0)::int from jsonb_array_elements(p_extras) x;
$$;

-- Checks what a joiner picked against what the trip offers now. The price they saw comes along, so a
-- price that changed while they were booking is refused instead of quietly charged.
create function public.price_extras(p_offered jsonb, p_picked jsonb, p_size integer) returns jsonb language plpgsql immutable set search_path = public as $$
declare x jsonb; o jsonb; n int; picked jsonb := '[]'::jsonb;
begin
  if p_picked is null or p_picked = 'null'::jsonb then return picked; end if;
  if jsonb_typeof(p_picked) <> 'array' or jsonb_array_length(p_picked) > 6 then raise exception 'Reload the page and choose your extras again.'; end if;
  for x in select * from jsonb_array_elements(p_picked) loop
    n := case when x ->> 'qty' ~ '^[0-9]{1,2}$' then (x ->> 'qty')::int end;
    if n is null or n > p_size then raise exception 'You can add each extra once per joiner at most.'; end if;
    continue when n = 0;
    select e into o from jsonb_array_elements(case when jsonb_typeof(p_offered) = 'array' then p_offered else '[]'::jsonb end) e
     where e ->> 'name' = x ->> 'name' and e ->> 'price' ~ '^[1-9][0-9]{0,4}$' limit 1;
    if o is null or x ->> 'price' is distinct from o ->> 'price'
       or exists (select 1 from jsonb_array_elements(picked) had where had ->> 'name' = o ->> 'name') then
      raise exception 'The organizer changed this trip''s extras. Reload the page and choose them again.';
    end if;
    picked := picked || jsonb_build_object('name', left(o ->> 'name', 60), 'price', (o ->> 'price')::int, 'qty', n);
  end loop;
  return picked;
end $$;

-- A booking that gets smaller (released slots) can't keep more of an extra than it has joiners.
create function public.fit_booking_extras() returns trigger language plpgsql set search_path = public as $$
begin
  new.extras := coalesce((select jsonb_agg(x || jsonb_build_object('qty', least((x ->> 'qty')::int, new.size)) order by i)
                            from jsonb_array_elements(new.extras) with ordinality e(x, i)), '[]'::jsonb);
  new.extras_total := public.extras_sum(new.extras);
  return new;
end $$;
create trigger fit_booking_extras before update of size on public.bookings
  for each row when (new.size < old.size) execute function public.fit_booking_extras();

-- Dropped first, not replaced: with both versions there, a call without extras would match the two.
drop function public.book_trip(text, date, integer, text, text, text, text, text, boolean, jsonb, jsonb, jsonb, uuid);
create function public.book_trip(p_trip text, p_date date, p_size integer, p_pickup text, p_pickup_time text, p_wallet text, p_wallet_number text, p_names text, p_listed boolean, p_companions jsonb DEFAULT '[]'::jsonb, p_emergency jsonb DEFAULT NULL::jsonb, p_booker jsonb DEFAULT NULL::jsonb, p_request uuid DEFAULT NULL::uuid, p_extras jsonb DEFAULT NULL::jsonb) RETURNS public.bookings
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  bk jsonb;
  me uuid := auth.uid();
  dep public.departures;
  t public.trips;
  who public.profiles;
  b public.bookings;
  people jsonb;
  picked jsonb;
begin
  if me is null then raise exception 'Sign in to reserve.'; end if;
  people := public.clean_details(p_companions, p_size, p_emergency);
  bk := public.check_guardians(p_booker, people);
  -- Joiner details rule (TP-014, ADR-006): from the due date on, every joiner's full name is
  -- needed before the booking confirms. Earlier bookings may add names later in My trips.
  if public.details_required(p_date) and jsonb_array_length(people) < p_size - 1 then
    raise exception 'This trip is % days away or less, so add every joiner''s full name now (% of % still missing).',
      public.app_setting('details_due_days')::int, p_size - 1 - jsonb_array_length(people), p_size - 1;
  end if;
  perform public.clear_old_details();
  perform public.expire_holds();
  select * into dep from public.departures where trip_id = p_trip and date = p_date for update;
  if not found or dep.status <> 'open' then raise exception 'This date is not open for booking.'; end if;
  -- One booking per submit (TP-013): the same request id again (a double click, a retry after a
  -- dropped connection) returns the booking already made. Checked after the date lock, so two
  -- identical requests at once can't both get past it.
  if p_request is not null then
    select * into b from public.bookings where request_id = p_request;
    if found then
      if b.user_id <> me or b.trip_id <> p_trip or b.date <> p_date then raise exception 'Reload the page and try again.'; end if;
      return b;
    end if;
  end if;
  if p_date < public.ph_today() then raise exception 'This date has passed.'; end if;
  if public.slots_left(p_trip, p_date) < p_size then raise exception 'Not enough slots left on this date.'; end if;
  select * into t from public.trips where id = p_trip;
  if t.organizer_id is null then raise exception 'This is a demo trip. Try the separate demo; no live reservation or payment is created.'; end if;
  picked := public.price_extras(t.details -> 'extras', p_extras, p_size);
  select * into who from public.profiles where id = me;
  insert into public.bookings (ref, trip_id, date, user_id, size, pickup, pickup_time, dp, balance,
                               wallet, wallet_number, names, listed, display_name, companions, emergency, hold_until, booker, request_id, extras, extras_total)
  values ('TP-' || upper(substr(md5(random()::text), 1, 6)), p_trip, p_date, me, p_size, p_pickup, p_pickup_time,
          (t.details ->> 'dp')::int * p_size,
          ((t.details ->> 'fee')::int - (t.details ->> 'dp')::int) * p_size,
          p_wallet, p_wallet_number,
          nullif(coalesce((select string_agg(x ->> 'name', ', ') from jsonb_array_elements(people) x), p_names), ''),
          coalesce(p_listed, false),
          -- "Ana Reyes" -> "Ana R."
          case when position(' ' in trim(who.name)) > 0
               then split_part(trim(who.name), ' ', 1) || ' ' || left(regexp_replace(trim(who.name), '^.* ', ''), 1) || '.'
               else trim(who.name) end,
          people,
          jsonb_build_object('name', left(trim(p_emergency ->> 'name'), 100), 'relation', left(trim(coalesce(p_emergency ->> 'relation', '')), 40),
                             'phone', left(trim(p_emergency ->> 'phone'), 20)),
          public.dp_hold_until(p_date), bk, p_request, picked, public.extras_sum(picked))
  returning * into b;
  return b;
end $$;

drop function public.organizer_bookings();
create function public.organizer_bookings() RETURNS TABLE(ref text, trip_id text, date date, size integer, pickup text, pickup_time text, dp integer, balance integer, wallet text, joiner_name text, joiner_phone text, status text, created_at timestamp with time zone, companions jsonb, emergency jsonb, hold_until timestamp with time zone, dp_reference text, dp_sent_at timestamp with time zone, expired_at timestamp with time zone, booker jsonb, extras jsonb, extras_total integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select b.ref, b.trip_id, b.date, b.size, b.pickup, b.pickup_time, b.dp, b.balance, b.wallet,
         p.name, p.phone, b.status, b.created_at,
         case when b.date >= public.ph_today() - 30 then b.companions else '[]'::jsonb end,
         case when b.date >= public.ph_today() - 30 then b.emergency end,
         b.hold_until, b.dp_reference, b.dp_sent_at, b.expired_at, b.booker, b.extras, b.extras_total
  from public.bookings b
  join public.trips t on t.id = b.trip_id and t.organizer_id = auth.uid()
  join public.profiles p on p.id = b.user_id
  order by b.date, b.created_at;
$$;

revoke all on function public.trip_mountains, public.closure_covers_trip, public.extras_sum, public.price_extras,
  public.fit_booking_extras, public.book_trip, public.organizer_bookings from public, anon, authenticated;
grant execute on function public.book_trip, public.organizer_bookings to authenticated;

insert into public.schema_migrations (version, note) values ('0004', 'multi-peak-extras');
commit;
