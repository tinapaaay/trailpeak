# ADR-021: Pages are written in English, and a dictionary swaps in Filipino

**Status:** Accepted for the pilot
**Date:** 2026-12-29
**Deciders:** Christine (product owner), to confirm in the pull request
**Related:** issue #51 (TP-046), ADR-001, ADR-014

## Context

Joiners should be able to read the whole booking journey in Filipino. TrailPeak is a static site with no build step, and its words sit in ten HTML pages, several scripts and the database's own messages.

## Decision

- The pages, scripts and database keep their English. `lang.js` replaces each sentence with its entry in `lang-fil.js` (or `lang-fil-help.js` for the FAQ, terms and privacy), including text the page adds later and the words screen readers hear.
- An entry is `"English sentence": "Filipino sentence"`. `{name}` stands for a value, `<0>…</0>` for a link or bold words, so a translation can use its own word order.
- **A sentence with no entry stays in English.** Nothing breaks when someone forgets one.
- Only text is written, never HTML (ADR-014). Form choices keep their English value, so what gets saved is the same in both languages.
- The choice is kept in the browser (`trailpeak.lang`), never sent to the server, and changes only when someone taps the switch.
- Dates, prices and what people wrote aren't translated.
- For the terms and the privacy policy, the English version decides if the two differ. **Christine to confirm.**

**When you change an English sentence on a joiner page, change its entry in the same pull request.** `tests/e2e/language.e2e.mjs` fails on English left on the main screens; `tests/language.test.mjs` checks every entry.

## Options considered

- **A second set of pages (`/fil/trip.html`).** Simple to read, but every later change would be made twice and the two would drift apart.
- **A key for every sentence in the code (`t("reserve.title")`).** The usual way with a build step. Here it means rewriting every page and script at once, and the pages become harder to read.
- **The browser's own translation.** Free, but it changes local terms and names, and can break forms.

## Consequences

- English visitors download only `lang.js` (about 10 KB). Filipino adds about 70 KB, plus 34 KB on the help pages, before compression.
- An edited English sentence loses its Filipino until the entry is updated.
- Organizer pages (dashboard, Post a trip, organizer sign-up) and sign-in emails stay in English for now.
- A native speaker should read the text before it's promoted to joiners.
