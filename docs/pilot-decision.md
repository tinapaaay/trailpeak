# Pilot decision

Issue: #29 (TP-024). The record of the continue, revise or stop outcome. Fill it in only with real counts from the pilot; leave a cell blank rather than estimate. Session notes live in [research/interview-notes-template.csv](../research/interview-notes-template.csv) copies, and the baseline questions are in [research/survey-forms.md](../research/survey-forms.md) (organizer form, questions 5a and 5b).

**Status:** Not decided. The pilot has not yet reached 20 bookings through TrailPeak links.

## When to decide

Only after **at least 20 bookings** made through TrailPeak links. Before that, record progress below but write no outcome.

| Bookings through TrailPeak links | Date checked |
| --- | --- |
|  |  |

Count them in `pilot_funnel_weekly` (Supabase SQL editor): `reservations_from_share`, minus the test bookings noted in the admin log.

## Rules

**Continue** needs all three:

| Measure | Needed | Actual | Pass? |
| --- | --- | --- | --- |
| Admin time per booking, compared with the baseline | ≥30% less | before: __ min, after: __ min, change: __% |  |
| Overbookings (more joiners than seats) | 0 | __ |  |
| Organizers who publish another trip | ≥60% (2 of 3, 3 of 4 or 3 of 5) | __ of __ |  |

- All three pass → **Continue**.
- Any one fails, and the cause looks fixable → **Revise**.
- Any one fails, and the cause is not fixable at reasonable cost → **Stop**.

Check overbookings two ways: `overbookings` in `pilot_admin_weekly` counts only the ones an organizer logged, so also compare the seats taken with the capacity of every date.

An overbooking is never averaged away: one overbooking means the promise ("dependable reservations") failed, so the outcome cannot be Continue.

## How admin time was measured

**This is the organizer's own time** (replying, checking DPs, updating the list), not the pilot operator's minutes in `pilot_admin_log`.

- **Before:** ask each organizer questions 5a and 5b **before they start on TrailPeak**. It can't be measured afterwards. Minutes per booking = 5a ÷ 5b.
- **After:** ask the same two questions about a busy booking day in the last two weeks of the pilot.
- **Change:** add up everyone's minutes and divide by everyone's bookings, before and after. Then change = (before − after) ÷ before.
- Use only organizers who answered both times, and say how many that was.

Example with made-up numbers: before, 120 minutes for 8 bookings is 15 minutes each. After, 90 minutes for 9 bookings is 10 each. The change is 5 ÷ 15 = 33% less, so it passes.

| Organizer (letter only) | Before: minutes | Before: bookings | After: minutes | After: bookings |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

These are the organizers' own estimates, so treat a result close to 30% with care. The first-pilot-week baseline in [SETUP.md](../supabase/SETUP.md) is for comparing the booking funnel from week to week, not for this measure.

## Outcome

**Decision:** Continue / Revise / Stop (delete the others)
**Date:**

### Reasons (with real counts)

-

### Fixes (for Revise) and who does them

| Fix | Linked issue | Owner | Due |
| --- | --- | --- | --- |
|  |  |  |  |

### Next review

**Date:**
**What will be checked:**

## Evidence

Link or summarize the notes from each session (no names, phones or emails).

| Session | Organizer or joiner (role only) | Date | Notes link or summary |
| --- | --- | --- | --- |
|  |  |  |  |

## After deciding

- [ ] Update the PRD (claude.ai artifact `PquYyR5i1XGg25fj8YaYuY`) with the decision.
- [ ] Re-check the list in [docs/reviews/2026-11-13-project-review.md](reviews/2026-11-13-project-review.md) and note what changed.
- [ ] Revisit ADR-003 (organizer approval) and ADR-004 (payment gateway), which both wait on this decision.
