# Assisted pilot runbook: onboard, run, pause, close

For issue #28 (TP-023). The pilot is **3–5 organizers for 4–6 weeks**, and its promise is dependable reservations: zero overbookings. This is the operator's checklist. The numbers come from [SETUP.md](../../supabase/SETUP.md#pilot-funnel-and-baseline-tp-022-adr-012); the test walkthrough is [pilot-booking-test.md](../testing/pilot-booking-test.md).

## Before the first organizer

- [ ] The P0 pilot issues, TP-003 (#16) and TP-021 (#26) are done.
- [ ] You ran the [pilot booking test](../testing/pilot-booking-test.md) on staging, then live, and noted the test booking number in the admin log.
- [ ] You logged the baseline (first pilot week; see SETUP.md, "Baseline").
- [ ] Each organizer told you their admin minutes and bookings from before TrailPeak (needed for #29; it can't be measured later).
- [ ] The **support contact** below is filled in and every organizer has it.

## What goes on GitHub

**This repository is public.** On #28, write only totals and unnamed summaries ("Organizer A posted 2 trips, 9 bookings, no incidents"), the same rule as the [interview kit](../../research/interview-kit.md). Never write an organizer's or joiner's name, number, booking number, complaint or the reason for a pause there. Those go in `pilot_admin_log`, which only the owner can read, and even there without joiners' names or numbers.

## Support contact

Fill in before onboarding anyone, and send it to each organizer in writing.

| | |
| --- | --- |
| Channel | _(e.g. Messenger or Viber number the operator watches)_ |
| Operator | _(name)_ |
| Hours | _(e.g. 8am–8pm Manila, every day of the pilot)_ |
| First reply within | _(e.g. 2 hours; 30 minutes on a hike day)_ |

Anything involving a joiner's safety, an overbooking or a money dispute is **urgent**: reply first, investigate after.

## Onboarding session (about 45 minutes per organizer)

Run it live, on a call. Practise first, on a **separate test trip**, so a made-up booking never takes a seat on a real one. Take notes with the [interview kit](../../research/interview-kit.md) (consent first, notes in `research/interview-notes-template.csv`).

1. Approve their account with `approve_organizer` (never by editing rows; ADR-003).
2. They post a **test trip**, with `TEST TRIP – practice only` as the hike time, as in the [pilot booking test](../testing/pilot-booking-test.md).
3. On it, they **practise outside entry**: add a booking made outside TrailPeak and see the slots go down.
4. On it, they **practise DP confirmation**: you book from a test joiner account and send the reference `TEST-123`, they record the DP as received, and you both see it change on the joiner's side.
5. Clean up: cancel the test bookings, then they **archive** the test trip. Note the test booking number in `pilot_admin_log`, because test bookings count in `pilot_funnel_weekly`.
6. Now they **publish a real departure** (a real date, price and DP) and **share the link** the way they normally do (Facebook group, chat). Check that it opens on a phone.
7. Explain the rules: joiners pay the organizer directly, TrailPeak only records what the organizer confirms, and unpaid holds expire on their own.
8. Hand over the support contact and the pause/close steps below.

**Simulated payments stay in the demo only.** No payment gateway is switched on during the pilot (ADR-004). Made-up references like `TEST-123` are used only on the test trip and never on a real departure.

## Weekly review (every Monday)

Run the three queries from SETUP.md and log the week:

```sql
select * from pilot_funnel_weekly;
select * from pilot_waits_weekly;
select * from pilot_admin_weekly;
```

Then insert one `pilot_admin_log` row per organizer (minutes, messages, corrections, support cases, note). `pilot_admin_weekly` adds all organizers together, so read each one's numbers from the log:

```sql
select week_of, organizer, sum(admin_minutes) as minutes, sum(messages) as messages,
       sum(corrections) as corrections, sum(support_cases) as support_cases
from pilot_admin_log group by week_of, organizer order by week_of, organizer;
```

`overbookings` in `pilot_admin_weekly` counts only the ones an organizer logged. Check the seats themselves too. **This should return no rows:**

```sql
select trip_id, date, capacity, seats_taken(trip_id, date) as taken
from departures where seats_taken(trip_id, date) > capacity;
```

Review and write down:

| Area | Look at | Flag if |
| --- | --- | --- |
| Bookings | reservations, DP sent, DP confirmed, first-time vs returning | DP confirmed rate falls week over week |
| Effort | `admin_minutes`, `messages`, `corrections` per organizer | operator time grows faster than bookings |
| Repeat posting | organizers who published another departure | an organizer posts nothing for 2 weeks |
| Incidents | overbookings, wrong payments, complaints, support cases | **any overbooking** (stop and pause; see below) |

Put a short unnamed summary of each session and each weekly review in a comment on #28 (see "What goes on GitHub"), and copy any decision into the PRD (Pilot plan and Success metrics).

## Pause an organizer

Use when an organizer is unresponsive, doesn't refund a cancelled date within 3 days (see [operations-draft.md](../payments/operations-draft.md)), or something looks wrong.

1. Message the organizer first (unless it's urgent) with the reason.
2. Stop new bookings with the owner's suspension switch, which overrides trip status. Keep the list it returns:

   ```sql
   update trips set published = false where organizer_id = '<user id>' and published returning id;
   ```

3. Existing bookings stay and are honoured. Don't delete anything.
4. Log the date, the reason and those trip ids in `pilot_admin_log`. On #28, write only that an organizer was paused.
5. To resume, turn on **only the trips from that list**, so one hidden earlier for another reason stays hidden:

   ```sql
   update trips set published = true where id in ('<trip id>', '<trip id>');
   ```

## Pause or close the whole pilot

Pause (any overbooking, a data/privacy problem, or the operator can't keep up):

1. Run the pause step above for every pilot organizer.
2. Tell each organizer and the joiners with upcoming bookings what happens next.
3. Write an unnamed incident note on #28. Fix through a new migration if the cause is in the database (never edit a migration on `main`).

Close (end of week 4–6, or after a pause that isn't resumed):

1. Stop publishing new departures; let existing dates run or move/refund them per the cancellation policy.
2. Run the weekly review one last time and compare with the baseline.
3. Interview each organizer; record notes and decisions.
4. Revoke access only with `revoke_organizer` if the organizer is leaving (ADR-003).
5. Update the PRD with the decisions and close #28 with the evidence linked.

## Evidence for #28

| Acceptance criterion | Evidence |
| --- | --- |
| Each organizer published, shared and practiced outside entry and DP confirmation | unnamed session summary per organizer |
| Weekly review | weekly comments with totals |
| Support contact and pause/close procedure | this file, with the contact filled in |
| Simulated payments in the demo only | onboarding notes; no gateway enabled |
