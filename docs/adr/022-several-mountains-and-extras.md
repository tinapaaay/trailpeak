# ADR-022: One main mountain plus a list of others; the database prices optional extras and the booking keeps them

**Status:** Accepted for the pilot
**Date:** 2026-12-29
**Deciders:** Christine (product owner), by merging this
**Related:** issue #50 (TP-045), ADR-009 (seat rules), ADR-014 (untrusted text), ADR-019 (closures)

## Context

Organizers run twin hikes and trilogies, and sell add-ons such as a side trip or a tent. A trip could name only one mountain, so a closure or a search for the second one missed it. Extras were free text, so a joiner couldn't see the full cost before reserving.

## Decision

- **Mountains:** `details.title` stays the main mountain, so old trips need no change. `details.peaks` holds up to 3 more. Pages work out the joined name, the highest height and the hardest difficulty when a trip loads; they aren't saved, so they can't disagree with the list.
- **Closures:** a closure on any mountain of the trip closes the date (`closure_covers_trip()`).
- **Extras:** `details.extras` holds up to 6 names with a price per joiner. `book_trip()` checks each one against the trip, refuses a price that changed since the page loaded, and saves what was picked in `bookings.extras` and `extras_total`.
- **Money:** extras are paid to the organizer on meetup day. They change neither the DP nor `balance`, which stays the rest of the event fee. Pages add `extras_total` when they show what to bring or collect.
- **Seats:** an extra takes none, and none can be bought more times than there are joiners. If the organizer releases slots, a trigger reduces the extras to fit.

## Options considered

- **Put extras in `balance`.** One number fewer, but releasing slots divides `balance` by the number of joiners, which would be wrong when only some took the extra.
- **Tables for trip mountains and booking extras.** Better for reports, but more access rules and joins for lists of a few items that are always read with their trip or booking.
- **Let the page send the total.** Less code, but a changed page could send any price.
- **Ask for a higher DP when extras are picked.** That changes what holds a seat, which belongs with the payment decisions.

## Trade-off analysis

Keeping a copy of the price on the booking repeats data on purpose: an organizer can change prices later without changing what a joiner agreed to.

## Consequences

- Joiners can't change extras after reserving. They ask the organizer, or cancel and reserve again.
- Extras aren't counted per date, so an organizer with only two tents has to watch the total on the dashboard.
- Messages written by the database name the main mountain only.
- The new pages need migration 0004 before they can take extras. Without it, a booking with extras fails with an error and one without them works as before.

## Action items

- After the pilot, check whether joiners ask to change extras or organizers need a limit per extra.
