# Interview kit

Issue: #26 (TP-021). Everything around the questions: who to invite, what to say, how to take notes, and how answers become decisions. The questions are in [interview-guide.md](interview-guide.md); the Google Forms are in [survey-forms.md](survey-forms.md).

**Goal:** 3–5 organizers and 5 joiners, each talking through their **last real trip**.

## Plan

1. Pick people (below) and send the invitation.
2. They answer the form first. Read it before you talk, so you don't ask the same thing twice.
3. Talk for 15–20 minutes. Take notes in the [notes sheet](interview-notes-template.csv).
4. The same day, fill in the summary for that person.
5. After about 3 organizers and 5 joiners, fill in the decision table.

## Who to invite

Different kinds of people show different problems. Try to get:

| Organizers | Joiners |
| --- | --- |
| One who runs trips every week | One who books alone |
| One who runs one or two a month | One who books for a barkada |
| One who does major climbs | One who joined for the first time this year |
| One who cancelled a date recently | One whose trip was cancelled |

Avoid only asking friends: they tend to be kind instead of accurate. *Why:* this is called **sampling bias**.

## Invitations

**Organizer (Messenger):**
> Hi [name]! Si [your name] po ito. Gumagawa ako ng simpleng website para sa joiner hikes, at gusto kong maintindihan kung paano kayo talaga nagpapatakbo ng trips. Pwede ko po ba kayong makausap nang 15 minutes tungkol sa huling trip ninyo? Hindi po ito bentahan, at walang tama o maling sagot. May maikling form muna: [form link]. Anong araw at oras po kayo free?

**Joiner (Messenger):**
> Hi [name]! Gumagawa ako ng mas madaling paraan para mag-book ng joiner hikes. Pwede mo ba akong tulungan? 5-minute form lang tungkol sa huling hike mo: [form link]. Kung okay sa'yo, may maikling tawag din, mga 15 minutes. Salamat!

**Post for a hiking group** (ask the admins first if the group has rules on surveys):
> Nakasali ka na ba sa joiner hike ngayong taon? Gumagawa ako ng mas madaling paraan para mag-book, at gusto kong marinig ang karanasan mo. 5 minutes lang, walang kailangang i-download: [form link]

**Reminder, once only, after 3 days:**
> Hi [name], follow up ko lang po ito. Okay lang kung busy kayo. Kung may 15 minutes kayo this week, malaking tulong po.

Don't promise a discount, a slot or a feature in exchange for an interview: it changes what people say.

## Before you start: read this out

> Salamat sa oras mo. Gusto kong malaman kung ano talaga ang nangyari sa huling trip mo, kaya walang tama o maling sagot. Magsusulat ako ng notes, pero hindi ko isusulat ang pangalan mo. Pwede kang lumaktaw ng tanong o tumigil kahit kailan. Okay lang ba?

- Wait for a yes. Ask **separately** before recording, and delete the recording once your notes are done.
- If they share a chat screenshot, ask them to cover names and numbers first.

## While you talk

| Say | Not |
| --- | --- |
| "Walk me through your last trip." | "Would you use this?" |
| "What happened next?" | "Was that annoying?" |
| "Can you show me?" | "So you prefer GCash, right?" |
| *(wait 5 seconds)* | Filling the silence |

Show TrailPeak only at the end, if at all. *Why:* once people see your idea, they start answering about it instead of about their own trip.

## Notes: behavior apart from opinions

Copy [interview-notes-template.csv](interview-notes-template.csv) into Google Sheets (File → Import). One row per thing you heard. The **type** column is the important one:

- **did**: something that happened, with a number or an example. "Waited until 9 PM, then gave the slot away."
- **said**: an opinion or a guess about the future. "I'd pay ₱20."

When the two disagree, trust **did**.

Use "Organizer A" and "Joiner 2", never names. Don't write down anyone's health details, even if they mention them. Keep the sheet private: only totals and unnamed summaries go in GitHub, because this repository is public.

## Summary, one per person

Paste this in a comment on #26:

```
Organizer A / Joiner 1 · date · trips per month, or last hike
Last trip in one sentence:
Messages per booking:          Minutes on a busy day (organizers):
Channels used:
DP: how it's paid, how long the slot is held, how it's checked:
Last cancellation, and what happened to the DP:
What made them trust, or worry:
Willing to pay (did / said):
Most surprising thing:
```

## From answers to decisions

Fill this in at the end. The last column says what would change our mind, written down **before** hearing the answers, so we don't bend them to fit.

| Decision | Today | Ask | Change it if |
| --- | --- | --- | --- |
| DP hold time (#13) | 6 hours; 2 hours close to the trip | Organizers 5–7 | 3 or more organizers really hold slots much longer or shorter |
| Who pays, and how much (#30) | No fee in the pilot | Organizers 15–16 | Most would refuse any fee, or prefer one per joiner over a percent |
| Organizer cancels (#30) | Move or full refund within 3 days | Organizers 10–11 | Their last real refund took longer than 3 days |
| Outside bookings | Organizers add them by hand | Organizer 17 | Most say they'd stop doing it, or already keep two lists badly |
| Health notes (#93) | Not asked | Organizers 14a–14b, joiner 6a | At least 2 organizers acted on a health detail before or during a real trip |
| Trail map and pick-up map (#39, #42) | Route shape, nearby list | Joiner 8 | 3 or more joiners chose a trip because of pick-up or route |
| Strava on profiles (#94) | Not built | Organizer 12, joiner 6 | Organizers already check hiking experience before accepting people |
| FAQ (#45) | Written from our guesses | Joiners 3–4, 7 | Any question that 2 or more people had goes in, in their words |

Five people can show what the problems are. They can't prove how common they are, so write "3 of 5 joiners", not "60% of joiners".

## Done when

- [ ] 3–5 organizers and 5 joiners each have a summary on #26
- [ ] Every row in the decision table has an answer, or "not enough yet"
- [ ] The PRD's open decisions are updated
- [ ] Minutes on bookings are saved as the pilot's baseline (#29)
- [ ] Recordings are deleted
