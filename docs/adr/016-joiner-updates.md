# ADR-016: Joiner updates are a separate feed, written by the database, only for changes the joiner didn't make

**Status:** Accepted, Dec 5, 2026. Shipped in PR #115 and running on staging and live
**Date:** 2026-12-04
**Deciders:** Christine (product owner)
**Related:** issue #38 (TP-033, real booking notifications), the organizer activity feed (`organizer_activity`), ADR-014 (untrusted text)

## Context

Organizers had an activity feed; joiners had nothing. When an organizer recorded a DP, cancelled a date or released slots, or a hold expired, the joiner only found out if they happened to open My trips and spotted the change. The joiner is the person who loses out when they miss these.

## Decision

- **A separate table, `joiner_activity`,** shaped like `organizer_activity` (who, trip, date, booking, kind, one plain sentence, read time). Row-level security: a joiner reads only their own rows. Nobody writes or edits rows directly; `mark_joiner_activity_read()` only sets the read time on the caller's own rows.
- **Written by triggers, never by the website:** on `bookings` (expired, rebooked, released, details overdue, cancelled or moved by someone else), on `dp_receipts` (DP recorded or corrected) and on `departures` (date cancelled, one row per joiner still booked). So every way a change happens (the dashboard, a direct API call, the 5-minute pg_cron job) creates the update.
- **An update never blocks the change behind it** (TP-066, #118). Triggers run inside the same transaction as the change, so each one catches its own errors: an update that can't be written is logged as a warning and skipped, and the DP record, date cancel or `expire_holds()` run still saves.
- **Only changes the joiner didn't make.** Cancel and date changes notify only when `auth.uid()` is someone other than the booker. Expiry and overdue details always notify, because the tidy-up that writes them can run during the joiner's own page load.
- **In-app only.** A list in My trips and a count on the avatar. Email or SMS (#38) can later send the same rows: the events are recorded once, delivery is decided separately.
- Summaries contain only the joiner's own trip, date and amounts: no other person's name or phone.

## Options considered

- **One shared `activity` table with a `for_role` column.** Fewer tables, but every policy and query has to filter by role, and a mistake leaks an organizer's feed (with joiner names) to a joiner. Rejected: two simple tables are easier to keep private.
- **Work out updates on the page** by comparing bookings with what the browser saw last time. No database change, but it misses changes made while the joiner used another device, and can't tell who made a change. Rejected.
- **Notify the joiner about everything, including their own actions.** Simpler trigger, noisier feed: people would learn to ignore it. Rejected.

## Consequences

- Easier: adding email or SMS later (read unsent rows), and adding new kinds (add to the check constraint and the trigger).
- Harder: every new booking state change should ask "should the joiner hear about this?"
- **Old updates are deleted** (TP-070, migration 0002): a daily pg_cron job removes updates that are read and over a year old. Unread ones stay. It is separate from `expire_holds()`, which releases seats, so housekeeping can't slow or stop that. Without pg_cron nothing is deleted.
- **One update per change is enough.** The trigger reports only the first thing that matches, which would hide one half of a change that both moves and cancels a booking. No booking function does that: `move_booking` changes the date but never the status, and cancel, release and expiry never change the date. A new function that combines them must revisit this.
- Not covered yet: a warning *before* a hold expires (needs a scheduled job and is most useful by SMS or email, so it belongs with #38), and "slots reopened" (#52, added in the December 29 update below).

## Update, December 24, 2026 (TP-070, issue #122)

- **One row per change is enough.** The trigger records only the first thing that matches, so an update that both moved and cancelled a booking would report one. No real flow does that: signed-in users can only read `bookings`, and of the functions that write to it, `move_booking` changes the date and `cancel_booking`, `cancel_bookings_on_date` and `release_overdue_booking` change the status, never both. A new function that does both must write its own update.
- **The count stays right by asking, not by Realtime.** An open, visible page asks for the unread count about once a minute, and when the visitor comes back to it. Realtime would show it sooner, but keeps a connection open for every visitor and needs the table published for it. One small count request a minute is enough at pilot size. Revisit if joiners need updates within seconds.
- **Not yet:** the partial index on unread rows. The table is far below the hundreds of thousands of rows where it would help.

## Update, December 29, 2026 (TP-047, issue #52)

- **"Slots opened" is an update a joiner asks for.** `slot_alerts` keeps one row per joiner and date with the group size. A pg_cron job, `trailpeak-slot-alerts`, runs `send_slot_alerts()` every 5 minutes and writes one `slots_open` update when that many slots are free. `sent_at` stops a second one.
- **It checks the slots left, not what freed them.** A trigger would need to cover cancels, moves, releases, outside bookings, capacity, reopened dates and trails. Holds that run out change no row at all until the tidy-up, so a trigger would be late there too. The cost is a wait of up to 5 minutes.
- **An alert never holds a seat, and there is no queue.** Everyone whose group fits is told, and the first to book gets the slots. Holding them would let one person block a date without paying a DP.
- **Alerts are deleted after the date passes.** Without pg_cron none are sent. Email or SMS (#38) can later send the same rows.
