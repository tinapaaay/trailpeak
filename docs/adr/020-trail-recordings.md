# ADR-020: Trail recordings are read in the browser and saved, simplified, in the trip's details

**Status:** Accepted for the pilot
**Date:** 2026-12-24
**Deciders:** Christine (product owner), to confirm in the pull request
**Related:** issue #41 (TP-036), issue #40 (TP-035), ADR-001, ADR-014

## Context

Organizers want to show a route they recorded. A GPX file can be several megabytes, and it holds more than a route: exact times, and sometimes the way to someone's home. There is no server that could process files, and no map provider yet (#39).

## Decision

- The browser reads the file (`gpx.js`). **The file is never uploaded.** Saved: at most 300 points (position, height, distance so far), the totals, the recording date and the date it was added. Times of day are dropped.
- It lives in `trips.details.track`. No new table or migration: the trip's own permissions already decide who can read and change it.
- Distance and climb are worked out from the full recording, before simplifying. Only moves of 5 m or more add distance, and only rises of 5 m or more add climb, because every recording wobbles.
- **Heights are never guessed.** If any point has none, no heights, climb or chart are saved or shown.
- `tpCleanTrack()` checks the saved numbers whenever a trip loads, and drops the whole recording if one is out of range (ADR-014).
- The organizer must say that they recorded it or may share it.

## Options considered

- **Keep the original file in Supabase Storage.** Full detail, but needs a bucket, its own access rules, size limits, clean-up, and keeps times and private places. Rejected for the pilot.
- **A separate table.** Keeps trip data smaller, but needs a migration and its own rules for one optional field.

## Consequences

- Each recording adds about 8 KB to the trip data every visitor loads. Fine for a pilot's few trips; **move recordings to their own table before about 50 trips have one.**
- The download is the simplified route, not the original recording.
- The browser's checks help honest organizers. Someone could still save a false route through the API, so the page says who shared it and that TrailPeak hasn't checked it.
