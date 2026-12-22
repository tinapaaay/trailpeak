# ADR-019: The owner records closed mountains; the database refuses new seats and leaves existing bookings alone

**Status:** Accepted for the pilot
**Date:** 2026-12-22
**Deciders:** Christine (product owner)
**Related:** issue #46 (TP-041), ADR-003 (approvals in the SQL editor), ADR-009 (seat rules), ADR-010 (reconciliation log), ADR-017 (cancelling a date)

## Context

A mountain can close while several organizers have dates on it. Until now each organizer had to notice and close their own dates, and nothing stopped a joiner from booking a closed mountain.

## Decision

- **Who:** only the TrailPeak owner, in the Supabase SQL editor, with `close_mountain()` and `reopen_mountain()`. Both need a source and a named person. Signed-in accounts can't call them.
- **Record:** one row per closure in `mountain_closures`. Reopening adds who, when and the source to the row; what was recorded first never changes. Nobody but the SQL editor can read the table. Pages get the mountain, dates, source, reason and check time from `closed_departures()`, never who recorded it.
- **Matching:** by the trip's title. Case, punctuation and "Mt."/"Mount" don't matter, and a mountain covers its "via" trails. Nothing else is guessed: `close_mountain()` lists similar names it did *not* close.
- **Blocking:** one trigger on `bookings` and `outside_bookings` refuses any change that adds people to a closed date. Seat counts still come only from `booking_holds_seat()`.
- **Existing bookings:** untouched. The organizer is told and decides, as in ADR-010.

## Options considered

- **Check inside each booking function.** Six places to keep in step, and the next new one could forget. A trigger sits where all of them end up. Its cost: the check is less visible when reading one function, so the migration says which paths rely on it.
- **Set the departures to `closed`.** Pages already understand it, but it overwrites the organizer's own choice, an organizer could press Reopen, new dates would be missed, and reopening couldn't tell which dates to restore.
- **Cancel the affected dates.** Closures are sometimes lifted within days; cancelling is final and creates refunds.
- **An admin page.** Needs an admin role and its own security review. Revisit if closures become frequent.
- **A `mountain_id` on trips.** Exact matching, but organizers type their own mountains and existing trips have none. Revisit with the map work, which needs a mountain list anyway.

## Trade-off analysis

Matching by name can miss a misspelt trip. We prefer a miss that is listed for the owner over closing the wrong mountain. A closure depends on the owner hearing about it, so the organizers' check two days before stays.

## Consequences

- A closure recorded while people are booking waits for bookings in progress, so its report counts everyone who got in.
- An organizer can add a date on a closed mountain; it shows as closed and can't be booked until it reopens.
- Pages read closures when they load. A page left open can still show a date as free, and the database refuses it with the reason.

## Action items

- After the pilot, look at how often closures are recorded and decide on an admin page.
