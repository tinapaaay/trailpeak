# ADR-018: The installed app keeps the upcoming joiner list on the organizer's phone

**Status:** Accepted, Dec 15, 2026 (built for #113, TP-064, on the owner's go-ahead before the pilot decision #29)
**Date:** 2026-12-15
**Deciders:** Christine (product owner)
**Related:** issue #113 (TP-064), ADR-001 (static site on GitHub Pages), ADR-006 and TP-017 (30-day deletion of joiner details), ADR-014 (untrusted text)

## Context

Organizers register joiners at the jump-off, where there is often no signal. The joiner list (names, ages, guardians, pick-ups, mobiles, emergency contacts) was fetched fresh from Supabase on every dashboard load and never kept on the phone. With no signal the dashboard didn't open at all, because the pages and the Supabase library also came from the network.

## Decision

- **Installable app (PWA).** A web app manifest on every page (`display: standalone`, opens the dashboard) and a service worker (`sw.js`) registered by `auth.js`.
- **The service worker saves files, never data.** Network first: every request tries the live site, and the saved copy is used only when the network fails or takes more than 5 seconds. It saves only the site's own files and the pinned Supabase library. Supabase responses (bookings, accounts) are never put in its cache.
- **The joiner list is kept in one localStorage key** (`trailpeak.offline-joiners.v1`) that the dashboard writes after each online load, replacing the whole copy:
  - only dates from today on, with at least one booking, not cancelled;
  - only what registration needs: names, ages, guardians, pick-ups, mobiles, emergency contacts, outside-booking source. No DP amounts, references or wallets;
  - tied to the account id, and read back only for that account;
  - a date is dropped the day after it, on read, even if the phone never comes back online;
  - `clearLocalAccount()` deletes it, so it goes on sign-out, on an expired session and on an account switch.
  Because every online load replaces the copy, details the server deletes after 30 days can't survive on the phone (they are past dates anyway).
- **Offline is read-only.** When the bookings can't load and a saved list exists, the dashboard shows only that list, with when it was saved. Everything that writes to the server is hidden. Check-in boxes and "Copy joiner list" still work (check-ins were never saved).

## Options considered

### A: localStorage key written by the page (chosen)
| Dimension | Assessment |
| --- | --- |
| Complexity | Low: same storage the site already uses for its trip cache and account |
| Privacy control | High: one key, one owner, cleared by the same function as the sign-in |
| Scale | Fine: a few dates of joiner rows are a few kB |

### B: Let the service worker cache the Supabase responses
Less page code, but personal data would sit in a cache keyed by URL that sign-out doesn't know about, including DP and wallet fields the jump-off doesn't need. Rejected.

### C: IndexedDB
More room and structure than needed, and a second storage system to clear on sign-out. Rejected for now.

### D: Cache first (offline-first) for pages
Faster on bad signal, but an installed app could keep showing an old version after a deploy. Rejected: network first with a 5-second fallback.

## Trade-off analysis

The joiner details now exist on the organizer's phone between dashboard visits, which they didn't before. That's the point of the feature, and the same people already copy the list into notes and chats ("Copy joiner list"). The saved copy is smaller than that text (no money details), ends with sign-out, and expires a day after the trip.

**Shared origin.** All of the owner's GitHub Pages projects share one origin, `tinapaaay.github.io`, and browser storage is locked per origin, not per folder. A script on another of those sites, opened on the same phone, could in principle read TrailPeak's localStorage, including the sign-in token it already holds today. That risk only becomes real if another of those sites runs hostile code. A custom domain for TrailPeak removes it.

## Consequences

- Easier: the dashboard opens offline from the home screen, with the list as of the last online visit.
- Harder: organizers have to open the dashboard once before losing signal. The install hint says so. A booking made after that visit isn't on the phone.
- The service worker cache name (`trailpeak-pages-v1`) changes only when the list of files saved at install changes. Ordinary deploys need nothing, because pages are fetched network first.

## Action items

1. [x] Manifest, icons, service worker, offline dashboard, install hint, tests (`tests/offline.test.mjs`, `tests/e2e/offline.e2e.mjs`).
2. [ ] Ask pilot organizers whether they have signal at the jump-off (#26), and whether they installed it.
3. [ ] Consider a custom domain for TrailPeak (closes the shared-origin risk).
4. [ ] Push notifications: separate issue (needs server code).
