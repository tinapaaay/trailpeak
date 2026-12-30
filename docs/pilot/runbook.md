# Assisted pilot runbook: onboard, run, pause, close

For issue #28 (TP-023). The pilot is **3–5 organizers for 4–6 weeks**, and its promise is dependable reservations: zero overbookings. This is the operator's checklist. The numbers come from [SETUP.md](../../supabase/SETUP.md#pilot-funnel-and-baseline-tp-022-adr-012); the test walkthrough is [pilot-booking-test.md](../testing/pilot-booking-test.md).

## Before the first organizer

- [ ] The P0 pilot issues, TP-003 (#16) and TP-021 (#26) are done.
- [ ] You ran the [pilot booking test](../testing/pilot-booking-test.md) on staging, then live, and noted the test booking number in the admin log.
- [ ] You logged the baseline (first pilot week; see SETUP.md, "Baseline").
- [ ] The **support contact** below is filled in and every organizer has it.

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

Run it live, on a call, and take notes with the [interview kit](../../research/interview-kit.md) (consent first, notes in `research/interview-notes-template.csv`).

1. Approve their account with `approve_organizer` (never by editing rows; ADR-003).
2. They **publish a real departure** (a real date, price and DP, not a test trip).
3. They **share the link** the way they normally do (Facebook group, chat) and you check it opens on a phone.
4. They **practice outside entry**: add a booking made outside TrailPeak so the seats stay correct.
5. They **practice DP confirmation**: use a made-up booking from a test joiner account, record the DP as received, and see it change on the joiner's side. Cancel the test booking afterwards.
6. Explain the rules: joiners pay the organizer directly, TrailPeak only records what the organizer confirms, and unpaid holds expire on their own.
7. Hand over the support contact and the pause/close steps below.

**Simulated payments stay in the demo only.** No payment gateway is switched on during the pilot (ADR-004). Made-up references like `TEST-123` are used only on test bookings and never on a real departure.

## Weekly review (every Monday)

Run the three queries from SETUP.md and log the week:

```sql
select * from pilot_funnel_weekly;
select * from pilot_waits_weekly;
select * from pilot_admin_weekly;
```

Then insert one `pilot_admin_log` row per organizer (minutes, messages, corrections, support cases, note). Review and write down:

| Area | Look at | Flag if |
| --- | --- | --- |
| Bookings | reservations, DP sent, DP confirmed, first-time vs returning | DP confirmed rate falls week over week |
| Effort | `admin_minutes`, `messages`, `corrections` per organizer | operator time grows faster than bookings |
| Repeat posting | organizers who published another departure | an organizer posts nothing for 2 weeks |
| Incidents | overbookings, wrong payments, complaints, support cases | **any overbooking** (stop and pause; see below) |

Put a short note for each session and each weekly review in a comment on #28, and copy any decision into the PRD (Pilot plan and Success metrics).

## Pause an organizer

Use when an organizer is unresponsive, doesn't refund a cancelled date within 3 days (see [operations-draft.md](../payments/operations-draft.md)), or something looks wrong.

1. Message the organizer first (unless it's urgent) with the reason.
2. Stop new bookings: `update trips set published = false where organizer_id = '<user id>';` (the owner's suspension switch; it overrides trip status).
3. Existing bookings stay and are honoured. Don't delete anything.
4. Log it in `pilot_admin_log` and on #28 with the date and reason.
5. To resume: set `published = true` on their trips again.

## Pause or close the whole pilot

Pause (any overbooking, a data/privacy problem, or the operator can't keep up):

1. Run the pause step above for every pilot organizer.
2. Tell each organizer and the joiners with upcoming bookings what happens next.
3. Write an incident note on #28. Fix through a new migration if the cause is in the database (never edit a migration on `main`).

Close (end of week 4–6, or after a pause that isn't resumed):

1. Stop publishing new departures; let existing dates run or move/refund them per the cancellation policy.
2. Run the weekly review one last time and compare with the baseline.
3. Interview each organizer; record notes and decisions.
4. Revoke access only with `revoke_organizer` if the organizer is leaving (ADR-003).
5. Update the PRD with the decisions and close #28 with the evidence linked.

## Evidence for #28

| Acceptance criterion | Evidence |
| --- | --- |
| Each organizer published, shared and practiced outside entry and DP confirmation | session notes per organizer |
| Weekly review | weekly comments with the query rows |
| Support contact and pause/close procedure | this file, with the contact filled in |
| Simulated payments in the demo only | onboarding notes; no gateway enabled |
