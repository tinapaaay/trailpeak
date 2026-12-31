# ADR-023: Rules for trip requests and private hikes, before anything is built

**Status:** Proposed. Nothing here is built, and it shouldn't be until the pilot decision (#29)
**Date:** 2026-12-30
**Deciders:** Christine (product owner)
**Related:** issue #49 (TP-044), ADR-003 (organizer approval), ADR-009 (seat rules), ADR-016 (joiner updates)

## Context

A barkada leader wants to ask for a hike by date, group size and pick-up, then compare offers from organizers. Issue #49 asks for three rules to be settled first: when an offer expires, who sees whose contact details, and what an offer does to slots.

## Proposed decision

**1. Who can take part**

- Any signed-in joiner can ask, with at most 3 open requests at a time.
- Only approved organizers can see requests and send offers, one offer each per request. Joiners see the organizer's name, rating and ID check, so an offer is never anonymous.

**2. When things expire**

- A request closes 14 days after it's posted, or 7 days before the hike date, whichever comes first.
- An offer lasts 72 hours, or until the request closes if that's sooner. The organizer can withdraw it before it's accepted.
- Expiry is worked out when the page loads, as DP holds are (ADR-002), so an expired offer can never be accepted while a tidy-up is late.

**3. Who sees contact details**

- Before accepting, organizers see the mountain, date, group size, pick-up area and the joiner's first name and last initial. They don't see a mobile number, email or other joiners' names.
- After accepting, both sides see what a normal booking shows today, and only for the chosen organizer.
- Notes are limited to 300 characters, shown as plain text, and ask people not to add phone numbers.

**4. What an offer does to slots**

- An offer holds no slots, and doesn't touch any published trip.
- Accepting one creates a private trip date with the group's size as its capacity, and a booking made through `book_trip()`. The usual DP deadline, cancellation and refund rules then apply.
- The private trip isn't on Home or in search. Only the organizer and the person who booked can open it.
- Accepting one offer closes the request and declines the others. The database does this in one step, so two offers can't both be accepted.

## Options considered

- **A form that messages the organizer (cheapest).** No comparison and no record, but it could test demand during the pilot with no database change.
- **Offers that hold slots on a published trip.** Lets one person block several trips without paying, and it would need a second seat rule beside `booking_holds_seat()`.
- **Showing contact numbers in offers.** Faster to agree, but it moves the deal off TrailPeak and shares numbers with organizers who aren't chosen.

## Trade-off analysis

Keeping numbers hidden until an offer is accepted slows down questions about details. It protects people who are only comparing, and it matches what TrailPeak already promises in its privacy policy.

## Consequences

- Needs new tables for requests and offers with row-level security, a "private" trip setting that every public query respects, and new joiner updates.
- The privacy policy, terms and Filipino text would change in the same pull request.

## Questions for Christine

1. Is 72 hours right for an offer? Interviews with organizers (#26) can test this.
2. Can a request name no mountain ("anywhere near Manila")? This proposal says it must name one.
3. Should a private hike use the same DP rules as a public one? This proposal says yes.
4. Is it worth trying the simple message form during the pilot first?

## Action items

- [ ] Christine answers the questions above
- [ ] Pilot decision (#29) says demand is real
- [ ] Mark this Accepted, then build
