# ADR-017: Cancelling a date cancels its bookings and marks DPs for refund

**Status:** Accepted, Dec 13, 2026 (decided by Christine on issue #120)
**Date:** 2026-12-13
**Deciders:** Christine (product owner)
**Related:** issue #120 (TP-068), ADR-016 (joiner updates), #30 (TP-025, refund operations)

## Context

When an organizer cancelled a date, its bookings stayed `confirmed`. The joiners got a "date cancelled" update (ADR-016), but their bookings still counted as active, nothing recorded that a DP was owed back, and a past cancelled date's bookings even showed as "Done" in My trips.

## Decision

- **The database cancels them, in the same transaction as the date.** A trigger on `departures` calls `cancel_bookings_on_date()` when a date becomes `cancelled`. Every still-confirmed TrailPeak booking and outside booking on it is cancelled with the reason "The organizer cancelled this date". Already-cancelled and expired bookings are left alone.
- **Refunds are flagged, not paid.** `refund_status` becomes `pending` when the organizer recorded a DP **or** the joiner sent a DP reference (the organizer checks what arrived). Otherwise it stays `none`. The organizer still sends the money back by hand; payments are #30.
- **One message each.** Each joiner gets one update that says what happens to their DP, and the organizer gets one Activity line for the date with what to refund. The usual per-booking "cancelled" lines are switched off for this one change with a transaction-local setting (`trailpeak.date_cancel`).
- **Updates never block the cancel** (TP-066): if writing one fails, the cancel still saves.
- **Dates cancelled before this change** are cleaned up once by `schema.sql` (safe to run again), without new updates, because joiners were already told.

## Options considered

- **Keep bookings confirmed until the joiner moves or asks for a refund.** Smoother for joiners who want another date, but a booking on a date that won't happen stays "active" until someone acts, and refunds can be forgotten. Rejected.
- **Cancel them from the dashboard page.** Simpler SQL, but a date cancelled any other way (API, SQL editor) would leave bookings behind. Rejected: the database owns booking state.

## Consequences

- Easier: refunds can be listed and followed up (`refund_status = 'pending'`); seats, My trips and the dashboard all agree.
- Harder: a joiner who wants another date books it fresh (and pays a new DP) while waiting for the refund. If that becomes a pain, a "move to another date" offer can be added later.
- A cancelled date still can't be reopened (it never could).
