# Architecture Decision Records

One short file per technical decision: the context, the options, why one won, and what it costs us. The PRD says *what* TrailPeak does; these say *how* and *why that way*. Add a new file instead of editing an old decision; mark the old one "Superseded by ADR-00X".

| ADR | Decision | Status |
| --- | --- | --- |
| [001](001-static-site-supabase.md) | Static site on GitHub Pages with a light Supabase backend | Accepted |
| [002](002-dp-hold-expiry.md) | Release unpaid DP holds by computing them at read time, with pg_cron for labels | Accepted |
| [003](003-manual-organizer-approval.md) | Approve pilot organizers by hand in the SQL editor | Accepted for the pilot |
| [004](004-payment-gateway.md) | Payment gateway for real DP payments (PayMongo vs Xendit vs direct) | Proposed |
| [005](005-booking-payment-refund-states.md) | Separate booking, payment and refund states into orthogonal lifecycles | Accepted for the pilot and payment gateway |
| [006](006-joiner-details-cutoff.md) | One Manila-date cut-off for joiner details, decided in the database | Accepted (3 days to confirm) |
| [007](007-guardian-in-booking.md) | Under-18 hikers name a guardian from the same booking; the booker states their own age | Accepted for the pilot |
| [008](008-overdue-details-release.md) | Overdue joiner details alert the organizer in-app; slots are released only by the organizer | Accepted for the pilot |
| [009](009-concurrency-rules.md) | Concurrency rules for seats: one lock order, real-clock deadlines, one request id per submit | Accepted |
| [010](010-reconciliation-log.md) | Reconcile each departure by hand, logged in an append-only table that never blocks bookings | Accepted for the pilot |
| [011](011-trip-status.md) | Trips are draft, published or archived; the database hides drafts and archived trips | Accepted |
| [012](012-pilot-analytics.md) | Measure the pilot funnel in our own database with anonymous events; owner-only SQL views | Accepted for the pilot |
| [013](013-joiner-profile-details.md) | Profile keeps age and emergency contact; each booking keeps its own copy; no health data | Accepted |
| [014](014-untrusted-text.md) | Treat all typed text and trip details as untrusted: clean on load, escape on display, block inline scripts | Accepted |
| [015](015-database-migrations.md) | Change the database through numbered migration files recorded in a ledger, applied in the SQL editor | Accepted |
| [016](016-joiner-updates.md) | Joiner updates are a separate feed, written by the database, only for changes the joiner didn't make | Accepted |
| [017](017-date-cancel-cancels-bookings.md) | Cancelling a date cancels its bookings and marks DPs for refund | Accepted |
| [018](018-offline-joiner-list.md) | The installed app keeps the upcoming joiner list on the organizer's phone (localStorage, cleared on sign-out); the service worker saves files, never data | Accepted |
| [019](019-mountain-closures.md) | Closed mountains are recorded by the owner in the SQL editor; the database then refuses new seats and leaves existing bookings alone | Accepted for the pilot |
| [020](020-trail-recordings.md) | An organizer's GPX file is read in the browser; a simplified route of up to 300 points is saved in the trip's details | Accepted for the pilot |
| [021](021-filipino-text.md) | Pages are written in English; a dictionary file swaps each sentence for Filipino in the browser | Accepted for the pilot |
| [022](022-several-mountains-and-extras.md) | A trip keeps one main mountain plus a list of others; optional extras are priced by the database and kept on the booking, paid on meetup day | Accepted for the pilot |

Planned: map provider (parked).

Proposed, waiting for a decision: [023](023-trip-requests.md), rules for trip requests and private hikes.

**When to write one:** a PR that chooses between real options, changes the database structure in a lasting way, picks a provider, or sets a rule other code must follow. Not for ordinary features, copy, design tweaks or bug fixes.

Template: Status · Date · Deciders → Context → Decision → Options considered (complexity, cost, scale, familiarity; pros, cons) → Trade-off analysis → Consequences → Action items.
