# ADR-004: Payment gateway for real DP payments

**Status:** Proposed (research only; decide after interviews and the pilot, TP-024)
**Date:** 2026-12-29
**Deciders:** Christine (product owner); pilot organizers to review
**Related:** issue #31 (TP-026), #30 (TP-025), ADR-002 (slot holds), PRD P.6–P.7

## Context

During the pilot, joiners pay the DP directly to the organizer's GCash or Maya and the organizer marks it received. For real payments, TrailPeak wants joiners to pay inside the site, the DP to reach the organizer, and TrailPeak's commission to come off automatically, without TrailPeak holding other people's money in its own account.

What the choice must support: GCash and Maya (how joiners already pay), **split payouts** (organizer share + TrailPeak commission), refunds that don't land on the wrong party, onboarding small organizers, and webhooks we can verify once (TP-029). Costs must suit ₱500–₱3,000 DPs.

The capability notes below come from the providers' public pages and docs reviewed on 2026-12-29. Commercial terms and TrailPeak-specific approval must be confirmed with each provider's sales team before deciding.

## Current operating model and candidate ranking

The assisted pilot currently uses **direct payment**: the joiner pays the organizer by GCash or Maya, and the organizer confirms the receipt in TrailPeak. TrailPeak will not collect, split, hold or automatically refund money during the pilot. The existing booking, payment and refund states remain the source of truth for reservation operations; a receipt confirmation is not a gateway settlement. This operating model remains proposed until the owner and pilot organizers review it.

For a future in-site payment flow, **PayMongo is the preferred candidate**, with Xendit xenPlatform as the fallback. This is a candidate ranking, not a production selection. Both providers publicly document marketplace primitives, but the repository has no provider sales response or quote confirming TrailPeak's exact onboarding, split-payout, refund, fee and reconciliation requirements. Until that evidence is obtained, **split payouts remain proposed** and no gateway integration should be built or represented as live.

### Constraint and evidence matrix

| Requirement | PayMongo | Xendit | TrailPeak decision |
| --- | --- | --- | --- |
| Organizer onboarding | Linked-account onboarding and verification are documented; access is approval/configuration dependent | Sub-account verification and authorized-representative onboarding are documented | Confirm eligibility and required documents with sales before committing |
| Split payout | Linked accounts and Workflows document multi-party splits and platform fees | xenPlatform documents routes, split rules and platform fees | Supported in principle; **proposed only** until commercial terms and liability are confirmed |
| Refunds | Standard payment refunds are documented; split/refund behavior for this flow needs provider confirmation | Split fees are not automatically returned on refunds; the platform must plan the adjustment | Define who bears gateway fees and how already-paid payouts are recovered before launch |
| Fees | Marketplace/split pricing is not public in the material reviewed | Marketplace pricing and current transaction terms require a quote | Do not promise a commission or net refund amount yet |
| Reconciliation | Dashboard/reporting and workflow events are available; exact webhook and payout reports need confirmation | Transaction, balance and report tooling is documented | Require immutable provider IDs, webhook replay handling and a payout report before launch |

The public documentation validates technical fit; it does **not** satisfy the provider-confirmation requirement by itself. The missing sales confirmation is a release blocker for real payments, not for the direct-payment pilot.

## Options considered

### Option A: PayMongo Platforms (split payments)

| Dimension | Assessment |
| --- | --- |
| Complexity | Medium: parent account + organizer child accounts, split payments, webhooks |
| Cost | Payment-method and platform pricing for this marketplace flow require a current quote; split and refund pricing is not confirmed |
| Scalability | Built for marketplaces |
| Familiarity | Philippine company; GCash, Maya, cards, QR Ph |

**Pros:** split payments are a documented feature; a refund can be split in proportion, or the platform can choose who bears it (`split_refund`); GCash refunds are supported for 180 days.
**Cons:** split and refund pricing isn't public; each organizer needs a verified child account (KYC friction for small organizers); per-organizer monthly fee adds up if many are inactive.

### Option B: Xendit xenPlatform (split rules)

| Dimension | Assessment |
| --- | --- |
| Complexity | Medium: master + sub-accounts, split rules by API |
| Cost | Payment-method, platform and any active-sub-account pricing require a current quote |
| Scalability | Built for platforms; regional |
| Familiarity | Large SEA provider; good docs |

**Pros:** flexible split rules (flat or percent); a sub-account fee only when it transacts that month; lower Maya rate.
**Cons:** split fees are **not** returned automatically on refunds, so we must design for it; refunds must name the sub-account; the new processing fee changes the math.

### Option C: No gateway: keep direct payment (the pilot model) and invoice commission

| Dimension | Assessment |
| --- | --- |
| Complexity | Low: already built |
| Cost | No gateway fees; TrailPeak bills organizers monthly |
| Scalability | Limited by trust and manual confirmation |
| Familiarity | How organizers work today |

**Pros:** nothing new to build; no KYC for organizers; no money held by TrailPeak.
**Cons:** joiners still pay outside the site; slots wait on organizer confirmation; collecting commission is manual and may go unpaid; no automatic refunds.

## Trade-off analysis

A and B can solve the core problem (the DP reaches the organizer, commission comes off, TrailPeak never holds the money). The deciding questions are ones only real conversations answer:

1. **Will organizers complete a gateway's KYC** to get a child/sub-account? If not, A and B fail at onboarding.
2. **What will commission be**, and on the DP or the full fee? On a ₱500 DP, any percentage gateway fee, applicable VAT and monthly per-organizer fees reduce the amount available for TrailPeak's commission. The actual impact requires a current provider quote. A small commission may not cover it.
3. **Who bears refund fees** (see the draft operations in `docs/payments/operations-draft.md`). Xendit documents that split fees are not returned automatically; PayMongo's behavior and the commercial treatment for both providers need confirmation for this flow.

Until those answers exist, **C stays in place** (the pilot operating model). The future-candidate ranking is **A (PayMongo)** for its Philippine marketplace fit and documented multi-party money movement, then **B (Xendit)**. This ranking must not be turned into a gateway selection without the missing provider confirmation.

## Consequences

- **Easier now:** nothing to build until the pilot proves organizers want TrailPeak.
- **Harder later:** whichever gateway wins needs webhook handling somewhere (Supabase Edge Functions, per ADR-001's open item), slot holds during checkout (TP-028, same pattern as ADR-002) and reconciliation (TP-031).
- **Legal check before going live:** confirm with the chosen provider (and a lawyer if needed) that routing payments through a licensed gateway's split feature means TrailPeak isn't holding or remitting funds itself under BSP rules. This ADR is not legal advice.

## Action items

1. [ ] Ask PayMongo and Xendit sales for written confirmation for TrailPeak: marketplace approval, organizer KYC/onboarding, split and refund fees, refund-fee liability, payout timing, webhook/report access and reconciliation exports
2. [ ] Have the pilot organizers review the direct-payment operating model and the proposed future commission/refund rules
3. [ ] Select a production gateway only after the written provider responses and pilot review; update this ADR to Accepted or Superseded

## Sources

- [PayMongo pricing](https://paymongo.com/pricing)
- [PayMongo Platforms](https://developers.paymongo.com/docs/paymongo-platforms)
- [PayMongo: refunding a split payment](https://developers.paymongo.com/docs/refunding-a-split-payment)
- [PayMongo: refunding transactions](https://developers.paymongo.com/docs/refunding-transactions)
- [Xendit split payments](https://docs.xendit.co/docs/split-payments)
- [Xendit xenPlatform overview](https://docs.xendit.co/docs/xenplatform-overview)
- [Xendit sub-account onboarding](https://docs.xendit.co/xenplatform-global-accounts-setup)
- [Xendit Philippines pricing](https://www.xendit.co/en-ph/pricing/)
- [Xendit pricing policy update](https://help.xendit.co/hc/en-us/articles/59516240127129-Xendit-Pricing-Policy)
