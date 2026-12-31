# Client intake template — the Brightwell Clinic demo

> **Feature Area**: Templates - Client intake
> **Config**: `src/templates/client-intake/app.yaml` (+ `config/`, `library/`, `seed/`)
> **E2E Specs**: `specs/templates/client-intake/client-intake.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template client-intake` scaffolds a client intake for a small practice
that takes requests from people outside it: a public intake in four steps that needs no account,
with rules on its questions, a hidden field filled from the link and a file upload; the table its
answers land in; a review queue where the team approves, declines or asks for more; a consent PDF
sent to the patient for signature once an intake is approved; and the appointments booked from
approved intakes, as a list and a weekly calendar. This file is its behavioural contract: what a
person who scaffolds the template, with or without its demo, must be able to do, on which page,
with which figures on the screen. Nothing here restates a pixel.

The demo is **Brightwell Clinic**, a fictional physiotherapy and sports-medicine practice taking
new patients online. Ines Marchetti (admin), Tomas Berg and Amara Osei (members) review the intakes
and book the visits. The seed holds six intakes and four appointments; every appointment in
`seed/` is relative to the day the seed runs, so `sovrium seed --today <day>` pins them.

What the template proves, and what it deliberately does not:

- It proves a long form taken in steps, built from configuration: a public
  intake in steps with Previous and Next; a question shown and required only on a condition (the
  pain scale, for a physiotherapy or sports visit); a skip to a later page (a returning patient
  jumps over the health questions); a hidden field filled from the link (`?referral=`); a file
  uploaded into the app's own bucket; one thank-you page; and an automation that flags the urgent
  intakes the moment they arrive.
- It proves the review and the signature that follow an intake: a queue of the intakes still waiting, urgent
  first, decided from a row or from the intake's drawer, and, once approved, the clinic's consent
  PDF mailed to the patient, signed on a page of its own with no account, and kept with its signed
  copy and its proof file.
- It proves that a practice leaving Jotform lands somewhere: the template scaffolds without its
  demo, says on each page where intakes come from, and takes a Jotform form through
  `sovrium import`.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That
  a multi-step form advances, a view sorts or a signing flow seals a PDF is proven by the
  platform's own stories; here it is proven that this template wires them where its storyline
  needs them.
- Two choices differ from the usual intake form, and neither waits on the platform: the consent is
  signed after approval, not inside the intake, and the insurance card is asked on the first step.
  Criteria 013 and 014 stay pending on that template change.

### Two kinds of story

- **US-TEMPLATE-CLIENT-INTAKE-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-CLIENT-INTAKE-002 to 013** go beyond the storyline, one story per area (`DAT` to `BLD`),
  one criterion per row. A row is one capability of its area: one the template does (level `a`) has
  a passing criterion asserting what it does; one the engine does but the template does not (level
  `b`) has a pending criterion (`test.fixme`) saying what the template must add; one the engine cannot
  do (level `c`) has no criterion and sits in the story's "Needs a capability" table, or in "Areas
  with no criterion" when its whole area is at `c`. Each criterion starts with its row id. The rule
  is in [`../README.md`](../README.md#stories-by-area).

### The seeded accounts

| Account                             | Role   | Password                            |
| ----------------------------------- | ------ | ----------------------------------- |
| `ines.marchetti@brightwell.example` | admin  | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `tomas.berg@brightwell.example`     | member | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `amara.osei@brightwell.example`     | member | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed; the first administrator comes from `AUTH_ADMIN_*` and the demo accounts from
`seed/users.yaml`. A member reads every intake, decides on it and books visits; only an admin
deletes. Answering the intake, and signing the consent from its link, need no account.

### Figures the seed must produce

| Figure                 | Value                                                                                    |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| Intakes                | 6: 2 Approved, 3 Waiting for review, 1 Needs information                                 |
| To review              | 4, in order: Leila Haddad, Ruth Okonkwo (Urgent), then Felix Brandt, Ana Costa (Routine) |
| Visits booked          | 2 (of 4 appointments: 1 Attended, 2 Booked, 1 Cancelled)                                 |
| Appointments this week | 3, from the seed day to + 3 days; the attended visit was the week before                 |
| Consent                | every seeded intake carries the sample consent PDF; none is signed                       |

Seeding loads the intakes as they stand; it does not run either automation.

---

## US-TEMPLATE-CLIENT-INTAKE-001: Client intake

The storyline: the Brightwell Clinic patient intake demo, end to end. (The title is the template's
name so that this story keeps mapping to `specs/templates/client-intake/client-intake.spec.ts`.)

**As a** small practice that wants to take its intakes on a server of its own,
**I want to** scaffold the template, seed it, send its intake to a stranger, review the intakes in
a queue, approve one and see its consent signed, book the visits on a calendar, and start the same
app empty and bring my own Jotform form into it,
**so that** I can tell, without writing any configuration first, whether my forms, their
submissions and the work that follows them survive the move.

**Status**: `[~]` Partial

### Storyline

1. **A patient answers** — the link from a referring doctor carries `?referral=GP-REF-17`; the
   first step asks who they are and takes a photo of the insurance card; a sports visit brings the
   pain scale, which must be answered; a new patient answers the health questions; the intake ends
   on "Thank you, your intake is in".
2. **The intake is kept whole, and triaged** — the record holds every answer, the referral and the
   card; severe pain flags it Urgent, so it joins the top of the queue.
3. **A returning patient goes faster** — a check-up asks no pain scale, and a returning patient
   goes straight from the visit to the last step.
4. **Summary** — how many intakes came in, how many wait for review or for information, the visits
   booked, a chart by reason and by status, and the intakes waiting longest.
5. **To review** — the four undecided intakes, urgent first then oldest, with Approve and Decline
   on each row, and the whole intake in a drawer that offers a decision only while it waits.
6. **Approve, and the consent follows** — a member approves an intake; the patient is mailed a
   link, reads whose consent it is and signs by typing their name; the intake comes back signed,
   with the signed PDF and its proof file.
7. **Appointments** — the visits as a list, and this week's on a calendar labelled by patient.
8. **Roles** — Tomas, a member, writes a review note but cannot delete an intake or an appointment.
9. **My form lands** — the same template scaffolded without its demo says where intakes come from,
   and a Jotform form imported into it answers at its own address with its submissions.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                                                                                                   | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-001        | The template validates and boots, its sign-in page names Brightwell Clinic, every team page sends an anonymous visitor to sign in, the records API lists nothing to them, a consent link that is not one answers 404, and the intake at /forms/patient-intake answers anyone                                                | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-002        | The admin and both members sign in and land on the Summary, whose sidebar leads to the review queue (counting the 4 undecided intakes), every intake, the form itself, the appointments and the calendar                                                                                                                    | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-003        | The Summary shows four figures read from the tables (6 intakes, 3 waiting for review, 1 needing information, 2 visits booked), a chart by reason and a chart by status, and the list of intakes waiting for review                                                                                                          | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-004        | To review lists the four undecided intakes, the two urgent ones first, then oldest first, with Approve and Decline on each row; a row opens the intake read-only in a drawer whose footer offers Approve, Ask for information (only while waiting for review) and Decline while the intake is undecided, and Edit always    | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-005        | Decline on a queue row, once confirmed, marks the intake Declined and it leaves the queue                                                                                                                                                                                                                                   | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-006        | A member approves an intake carrying the consent PDF from its drawer; the patient is mailed a /consent link, opens it with no account, reads the statement in their name and signs by typing it; the intake reads completed and holds the signature, the signed consent and the proof file, which its drawer then shows     | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-007        | A member writes an intake's review note but cannot delete an intake or an appointment: each delete answers 404 and the record is still there                                                                                                                                                                                | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-008        | Appointments lists the four seeded visits, and the Calendar opens on the current week with each visit labelled by its patient and last week's visits absent                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-009        | A signed-out patient who opens the intake with ?referral=GP-REF-17, uploads the card on the first step, picks a sports visit (which shows the pain scale and refuses Next without it), answers the health step and sends reaches Thank you; the intake holds every answer, the referral and the card, and is flagged Urgent | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-010        | A returning patient on a check-up is shown no pain scale, goes from the visit step straight to the last one over the health questions, and their intake is stored as returning, with no pain level or medication, and stays Routine                                                                                         | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-011        | Scaffolded with --no-demo, the template carries no seed, validates and boots; All intakes, To review and Appointments show their empty message, the Summary reads zero with its charts' empty messages, and the intake answers                                                                                              | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-012        | A Jotform form fetched with sovrium import fetch and imported into the empty scaffold with --write --apply, its conditions reported as TODOs on the dry run, answers at its own /forms address with its three submissions in their table, beside the template's own intake                                                  | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-013        | The consent is signed on the intake itself: a signature field on the last step takes a drawn signature in the browser, and the intake holds it                                                                                                                                                                              | ⏳     |
| APP-TEMPLATE-CLIENT-INTAKE-014        | The insurance card is asked on the visit step, after the patient's details, shows as attached there, and lands in the intake                                                                                                                                                                                                | ⏳     |
| APP-TEMPLATE-CLIENT-INTAKE-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with a Jotform form imported into it                                                                                                                                                                                                      | ✅     |

### Needs a capability

What the template does differently because the platform does, and what it uses instead.

Criteria 013 and 014 above are not in this table: the platform does both. A hosted form's `signature`
field takes a drawn or typed signature (DEC-1278, `APP-FORMS-412`), and a file input on a later step
of a multi-step form is wired and sent (DEC-1283, `APP-FORMS-414`). The intake uses the first for an
optional signature under its answers and asks for the card on its first step. Meeting them takes a
template change only: a required consent signature on the last step for 013, the card on the visit
step for 014.

| Gap                                                                         | What the template does meanwhile                                   | Capability needed                                      |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------ |
| A two-column field layout (label beside control) and its themed header band | One column, labels above controls, the card on the page background | none planned: the shadcn form anatomy stays one column |

### Implementation Notes

- The spec boots `src/templates/client-intake/app.yaml` itself and seeds it with
  `sovrium seed src/templates/client-intake/app.yaml --today 2026-11-09` into a private data directory.
  2026-11-09 is a Monday, so the week view holds the visits from the seed day to three days later
  and not the one held the week before; the calendar criterion pins the browser clock to that day.
- The patient walks the intake in a fresh browser context: no session and no draft is what a
  stranger has. The date of birth is typed into the date picker month first.
- The queue is the table's `to_review` view: the two undecided statuses, sorted by priority
  (Urgent is the first option, so it sorts first) then by submission time.
- The urgent rule is the `flag-urgent-intakes` automation, on create: pain 8 or more, or a
  post-surgery visit. The returning-patient criterion asserts the intake stays Routine; the
  sports-visit criterion is the positive control that the automation runs.
- The consent criterion points Felix Brandt's address at the shared mail catcher, so his link is
  read from an inbox no other run uses, and puts his address and status back afterwards. The
  signed consent stays on his record, as a signature does. Criteria that write (the two patients,
  the decline, the note, the approval) put the seed back, because several criteria share one
  booted app.
- The import criterion uses the pinned capture of the Jotform sandbox form ("Event Registration"),
  served by the fake vendor server; no spec calls Jotform. The import adds the form and its
  `<form>_responses` table; it adds no page, so the criterion reads the records API.

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- Signing flow: `src/templates/client-intake/config/signatures/treatment_consent.yaml`, with the
  `send-consent-for-signature` automation and the `consent-signing` page
- Toolbars: `src/templates/client-intake/library/block/`
- Seed: `src/templates/client-intake/seed/`, `seed/users.yaml` for the three accounts
- E2E spec: `specs/templates/client-intake/client-intake.spec.ts`

---

## US-TEMPLATE-CLIENT-INTAKE-002: Tables and columns

**As a** practice whose intakes and visits sit in tables today,
**I want to** keep the intakes and the appointments as two linked tables, every answer in a column of its kind and the figures I work out from them,
**so that** the move keeps the shape of our patient data, not only its text.

**Status**: `[x]` Complete

**Area**: `DAT` · **E2E Spec**: `specs/templates/client-intake/tables-and-columns.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                     | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-015            | DAT-01 · the intakes and the appointments live in two linked tables, each answer in a column of its kind, each appointment naming its patient | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-016            | DAT-02 · the template works out each patient age from the date of birth, in an Age column of the intakes                                      | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-DAT-REGRESSION | The tables and their columns hold what the template declares                                                                                  | ✅     |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/tables-and-columns.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-003: Views, reports and finding intakes

**As a** clinic team that sorts many intakes a week,
**I want to** see the intakes and the visits as tables and a calendar, filter, search and group them, read a report of the figures and take them out as a file,
**so that** I find the intake I need and know where the week stands.

**Status**: `[~]` Partial

**Area**: `VEW` · **E2E Spec**: `specs/templates/client-intake/views-reports-and-finding-intakes.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                        | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-017            | VEW-01 · the intakes read as a table, and the visits as a table and as a weekly calendar                                                                                                                         | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-018            | VEW-02 · the Status filter above the intakes keeps those of the status picked, and the search finds an intake by name                                                                                            | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-019            | VEW-03 · the intakes group by status and by practitioner, each group with its count                                                                                                                              | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-020            | VEW-04 · the Summary reports four figures, a chart by reason and a chart by status                                                                                                                               | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-021            | VEW-06 · Export CSV above the intakes downloads every intake, a row each                                                                                                                                         | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-022            | VEW-05 · the template prints the Summary from a Download PDF button, its figures and charts on paper without the sidebar, and shares it by a Copy link button whose address opens the same report for a teammate | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-023            | VEW-07 · the template turns on the app own analytics, so the intake page views, its submissions and the devices it was opened on are counted for the admin                                                       | ⏳     |
| APP-TEMPLATE-CLIENT-INTAKE-101            | VEW-03 · the template tags the intakes, each tag a badge of its own colour, and a Call back tab keeps the intakes tagged Call back                                                                               | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-VEW-REGRESSION | The views, the report and the ways of finding intakes the template ships                                                                                                                                         | ✅     |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/views-reports-and-finding-intakes.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-004: Reading and editing intakes

**As a** practitioner reading the intakes,
**I want to** open an intake beside the list, correct it through its form, bring paper intakes in from a file, print one and reply to the patient,
**so that** every intake is complete and answered without leaving the app.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/client-intake/reading-and-editing-intakes.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                   | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-024            | REC-01 · an intake opens read-only in a drawer beside the list, with every answer the patient gave                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-025            | REC-02 · Edit in an intake drawer reopens the intake as a form, and a corrected answer is saved                                                                                                                                                                             | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-026            | REC-05 · Import CSV above the intakes adds the intakes of a file typed from paper forms                                                                                                                                                                                     | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-027            | REC-06 · the intake form passes the WCAG 2.1 AA checks                                                                                                                                                                                                                      | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-028            | REC-03 · the template saves each new intake as a PDF attached to it, offered in its drawer under Intake PDF, prints the intakes one per page from a Print intakes link among the Intake actions of the page header, and prints one intake from its own page at /intakes/:id | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-029            | REC-04 · the template adds a Reply by email button to the intake drawer that writes to the patient                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-110            | REC-01 · the template tracks which intakes each teammate has read: a new intake is unread, opening it beside the list marks it read for that reader alone, and it can be marked unread again                                                                                | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-REC-REGRESSION | Intakes are read, edited, imported and checked as the template wires them                                                                                                                                                                                                   | ✅     |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/reading-and-editing-intakes.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-005: The intake, its steps and rules

**As a** practice that sends a long form to new patients,
**I want to** ask every kind of question in pages, check the answers, show a question only when it applies, carry a referral from the link and end on a thank-you,
**so that** patients finish the intake in a few minutes and it arrives complete.

**Status**: `[~]` Partial

**Area**: `FRM` · **E2E Spec**: `specs/templates/client-intake/the-intake-its-steps-and-rules.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                   | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-030            | FRM-01 · the intake answers at /forms/patient-intake with no account, and every intake sent is kept                                                                                                                                                                         | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-031            | FRM-02 · the intake asks a name, a date of birth on a calendar, an email, a phone, an address, a reason in a list, the symptoms and the pain as a number                                                                                                                    | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-032            | FRM-03 · the intake keeps the patient on the first step while the email is not an email, and says so                                                                                                                                                                        | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-033            | FRM-04 · the intake takes the insurance card as a photo or a PDF up to 10 MB, dropped on the first step                                                                                                                                                                     | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-034            | FRM-06 · the intake refuses an answer that fills its hidden trap field, and keeps it nowhere                                                                                                                                                                                | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-035            | FRM-07 · the referral in the link rides as a hidden field on the last step, never asked                                                                                                                                                                                     | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-036            | FRM-08 · an intake sent from a referral link is stored with that referral already filled in                                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-037            | FRM-11 · the intake runs in four pages, Step 1 of 4 above the first, with Previous and Next                                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-038            | FRM-13 · the pain scale is asked for physiotherapy and a sports injury only, and Next is refused while it is empty                                                                                                                                                          | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-039            | FRM-18 · a sent intake ends on its thank-you page, Thank you, your intake is in                                                                                                                                                                                             | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-040            | FRM-30 · the intake wears the clinic theme, its Geist type and its primary colour on the buttons                                                                                                                                                                            | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-041            | FRM-05 · the template asks the patient to sign the intake on its last step, an optional signature under the statement I confirm these answers are true to the best of my knowledge., kept with the intake                                                                   | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-042            | FRM-09 · the template quotes the patient name on the thank-you page                                                                                                                                                                                                         | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-043            | FRM-10 · the template asks the emergency contacts as a list the patient makes as long as she needs, a name and a phone per row, each row kept as a contact linked to the intake                                                                                             | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-044            | FRM-12 · the template adds a one-question-at-a-time intake at /forms/quick-intake                                                                                                                                                                                           | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-045            | FRM-14 · the template works out a pain band, Mild, Moderate or Severe, from the pain level, in a column of the intakes                                                                                                                                                      | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-046            | FRM-17 · the template thanks a returning patient with a thank-you of their own, Welcome back                                                                                                                                                                                | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-047            | FRM-19 · the template keeps last winter sports clinic intake at /forms/winter-sports-2026 closed since 31 March 2026 with its closed message, and a summer sports clinic intake at /forms/summer-sports-2027 that opens on 1 May 2027 and stops at 40 places                | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-048            | FRM-20 · the template asks the patient for her insurance policy number on the first step of the intake and keeps it encrypted: the database files on disk never hold it in clear, and no reader, the admin included, is answered it                                         | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-049            | FRM-21 · the template keeps a follow-up questionnaire at /forms/follow-up as a draft, unknown to a visitor and to a member, which the admin previews                                                                                                                        | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-050            | FRM-22 · the template offers the intake in French, opened from its French link, /forms/patient-intake?lang=fr                                                                                                                                                               | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-051            | FRM-23 · the template rewords the required-answer warning of its forms, the intake included, Please answer this question.                                                                                                                                                   | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-052            | FRM-24 · the template puts a referral form for partner doctors at /forms/gp-referral behind a shared password, read from BRIGHTWELL_GP_PASSWORD and named in its .env.example                                                                                               | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-053            | FRM-25 · the template adds a staff incident report at /forms/incident-report that asks for a sign-in, and fills it with the name and email of the staff member signed in                                                                                                    | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-054            | FRM-26 · the template lets a patient save the intake with Save and continue later and finish it from a link sent by email, nothing kept as an intake until she sends it                                                                                                     | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-055            | FRM-27 · the template takes one intake per browser: a browser that sent the intake is told so when it opens it again, and one intake is kept                                                                                                                                | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-056            | FRM-28 · the template drops the pain level a patient typed when the reason changes to one that does not ask it, so the intake keeps no pain                                                                                                                                 | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-057            | FRM-31 · the template leaves the Built with Sovrium badge off its intake                                                                                                                                                                                                    | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-096            | FRM-15 · the template keeps the question Which part of your body is affected? off until a reason is picked and for a general check-up, keeps the part a physiotherapy patient names on the intake, and asks the phone in the clinic format, +44 ## #### ####, told under it | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-097            | FRM-16 · the template offers the symptom Swelling only for a sports injury or after surgery, so a general check-up never lists it                                                                                                                                           | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-099            | FRM-35 · the template tells, in the scaffold notes, how to turn the clinic paper consent form, a fillable PDF, into an online form with sovrium import, and that a scanned one needs an AI provider                                                                         | ⏳     |
| APP-TEMPLATE-CLIENT-INTAKE-100            | FRM-29 · the template gives the intake a look of its own through its classes, its title in capitals and its Next button a pill                                                                                                                                              | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-102            | FRM-08 · the template prefills the visible reason question from the link, so /forms/patient-intake?reason=Physiotherapy opens with Physiotherapy picked, and the patient may change it                                                                                      | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-103            | FRM-30 · the template puts the clinic logo above the intake title, a file of its own site, on every step                                                                                                                                                                    | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-112            | a new patient who opens the intake from a physiotherapy link with a referral and answers every question, two symptoms, her pain, her health, her goals, one emergency contact and a drawn signature, has every answer kept on her intake and her contact kept linked to it  | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-113            | a call-back request sent from the quick intake and a visit booked from the booking form keep every answer, read back by the admin                                                                                                                                           | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-FRM-REGRESSION | The intake asks, checks and ends as the template declares it                                                                                                                                                                                                                | ✅     |

### Needs a capability

| Row    | Capability                               | Gap record          |
| ------ | ---------------------------------------- | ------------------- |
| FRM-32 | Taking a payment with the intake         | DEC-285 (by design) |
| FRM-33 | Donations, subscriptions and promo codes | DEC-285 (by design) |
| FRM-34 | Filling the intake with no connection    | DEC-1318            |
| FRM-36 | Downloading the intake as a fillable PDF | unrecorded          |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/the-intake-its-steps-and-rules.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-006: Workflows, approvals and reminders

**As a** clinic whose intakes start a chain of work,
**I want to** flag the urgent intakes, decide on each one in a queue, tell the clinic and the patient, book the first visit, hand out the tasks and send reminders,
**so that** nothing waits on someone remembering to do it.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/client-intake/workflows-approvals-and-reminders.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                            | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-058            | AUT-03 · an intake with a pain of 8 or more arrives Urgent, one with a pain of 5 stays Routine                                                                                                                                                                                                       | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-059            | AUT-04 · Ask for information in an intake drawer sends the intake back as Needs information, and it stays in the queue                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-060            | AUT-09 · the To review count in the sidebar tracks where the intakes stand, one fewer once an intake is decided                                                                                                                                                                                      | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-061            | AUT-01 · the template emails the clinic at intake@brightwell.example on each new intake, naming the patient and the reason                                                                                                                                                                           | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-062            | AUT-02 · the template emails the patient a copy of the intake as a PDF once it arrives                                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-063            | AUT-05 · the template books the first visit of an approved intake in a branch beside the consent request                                                                                                                                                                                             | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-064            | AUT-06 · the template gives the practitioner a Prepare the first visit task when an intake is approved                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-065            | AUT-07 · the template gives the practitioners 48 hours to decide on an urgent intake, states the deadline in their email, and reminds them every day, twice at most                                                                                                                                  | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-066            | AUT-10 · the template lets a patient book a 45-minute visit at /forms/book-a-visit, offered in her own time zone only the times the practitioners calendar in BRIGHTWELL_PRACTITIONER_CALENDAR shows free, the booking a visit of the appointments table and a workflow reminding her the day before | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-067            | AUT-11 · the template makes a visit summary PDF for each attended visit, attached to the appointment                                                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-098            | AUT-08 · the template emails the reviewers Approve and Reject links when an urgent intake needs a decision                                                                                                                                                                                           | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-104            | AUT-03 · the template picks the email recipient by the answer: a sports injury intake is also mailed to the sports desk, sports@brightwell.example, and a check-up is not                                                                                                                            | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-105            | AUT-04 · the template asks both practitioners to decide on an urgent intake and needs them all: one approval leaves it waiting, the second approves the intake                                                                                                                                       | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-106            | AUT-09 · the template tells the practice manager of each decision on an intake, naming the patient, the decision and how many intakes still wait for review                                                                                                                                          | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-AUT-REGRESSION | The workflows and the review queue run as the template declares them                                                                                                                                                                                                                                 | ✅     |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/workflows-approvals-and-reminders.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-007: Publishing the intake and the app

**As a** practice that puts its intake in front of patients,
**I want to** run the intake, the queue and the visits as one private app, share the intake link, send the consent to sign, and offer the app on a phone, a board, the clinic's own site and address,
**so that** patients reach the intake wherever they find us and the team works in one place.

**Status**: `[x]` Complete

**Area**: `APP` · **E2E Spec**: `specs/templates/client-intake/publishing-the-intake-and-the-app.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                      | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-068            | APP-01 · the intake, the review queue, the intakes and the visits come as one app, each a page of its sidebar                                                                                                                  | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-069            | APP-04 · the team pages answer a signed-in account only, while the intake answers anyone                                                                                                                                       | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-070            | APP-07 · the Summary links to the intake form, the address to share with patients                                                                                                                                              | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-071            | APP-12 · approving an intake that carries the consent PDF sends it to the patient for signature, the intake marked as sent                                                                                                     | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-072            | APP-02 · the template makes the clinic app installable on a phone home screen, with its name and icon                                                                                                                          | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-073            | APP-05 · the template adds a Board page at /board laying the intakes in a column per status                                                                                                                                    | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-074            | APP-08 · the template lets the intake show on the clinic website: the intake opts in to embedding, and the scaffold notes give the launcher snippet and SOVRIUM_FORM_EMBED_ORIGINS, named in its .env.example                  | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-075            | APP-09 · the template assigns the monthly room safety check to the practitioners and follows who answered: a Follow-ups page only the admin opens lists who has answered and who has not, and an answer moves its practitioner | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-076            | APP-10 · the template carries the clinic brand alone: the sign-in page, the intake and the team pages show the clinic name and icon, and no Sovrium badge                                                                      | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-077            | APP-11 · the template gives the clinic website a Book your first visit side tab that opens the intake, the launcher snippet in the scaffold notes and its script served by the app                                             | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-107            | APP-07 · the template shares the intake from the Summary by a QR code, an email invitation and a share on social media, each carrying the intake address                                                                       | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-APP-REGRESSION | The intake and the clinic app are published as the template declares them                                                                                                                                                      | ✅     |

### Needs a capability

| Row    | Capability                                  | Gap record          |
| ------ | ------------------------------------------- | ------------------- |
| APP-03 | Push notifications from the clinic app      | DEC-1318            |
| APP-06 | Selling products with a cart and a checkout | DEC-285 (by design) |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/publishing-the-intake-and-the-app.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-008: Working as a team

**As a** clinic team of several practitioners,
**I want to** share the same intakes and the same queue, and discuss an intake beside it,
**so that** decisions on a patient are made together, in one place.

**Status**: `[x]` Complete

**Area**: `COL` · **E2E Spec**: `specs/templates/client-intake/working-as-a-team.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                                                                                                                    | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-078            | COL-02 · a member reads every intake and every visit, and works the same review queue as the admin                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-079            | COL-01 · the template adds comments to the intake drawer, with a teammate mentioned                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-108            | COL-02 · the template gives the front desk a read-only seat: Noor Haddad, receptionist, reads every intake and every visit without their clinical answers, and the staff directory, works her call-back list, reads none of the emergency contacts, tasks, assignments, incident reports, room checks, sports sign-ups or team comments, changes no intake or visit, and is offered no decision in an intake | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-COL-REGRESSION | The team shares the intakes as the template allows it                                                                                                                                                                                                                                                                                                                                                        | ✅     |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/working-as-a-team.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-009: Roles and access

**As a** admin of the clinic app,
**I want to** give each person of the team an account and a role,
**so that** everyone reads what their role allows.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/client-intake/roles-and-access.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                               | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-080            | ACC-01 · the clinical team signs in as one admin and two members, the front desk seat beside them being 109                                                                             | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-109            | ACC-01 · the template declares a third role, receptionist, and a physiotherapy team whose own page at /physiotherapy opens for Tomas, in the team, and answers 404 to Amara, outside it | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-114            | ACC-01 · the template sends the Back to sign in link of its two-step page, opened with no sign-in waiting, to its own sign-in page at /sign-in                                          | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-ACC-REGRESSION | The team holds the roles the template declares                                                                                                                                          | ✅     |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/roles-and-access.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-010: Administration

**As a** admin who runs the clinic app,
**I want to** manage the people and the data in the operator console, keep the data on our own machine, offer single sign-on, see the usage and list our forms,
**so that** the app is ours to run and to account for.

**Status**: `[x]` Complete

**Area**: `ADM` · **E2E Spec**: `specs/templates/client-intake/administration.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                               | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-081            | ADM-01 · the admin opens the operator console and its people at /_admin, a member cannot                                                                                                                | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-082            | ADM-03 · the app keeps its database and the uploaded cards in the data directory it is started with                                                                                                     | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-083            | ADM-02 · the template offers single sign-on on its sign-in page, a Sign in with SSO button, once the operator gives the identity provider certificate in BRIGHTWELL_SSO_CERT, named in its .env.example | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-084            | ADM-04 · the template adds a Usage page at /usage charting the intakes sent each week                                                                                                                   | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-085            | ADM-05 · the template tells, in the scaffold notes, how another clinic app installs its intake with sovrium library add                                                                                 | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-086            | ADM-06 · the template adds a Forms page at /all-forms listing every form with its link, and counting the answers of the intake and of the call-back requests                                            | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-ADM-REGRESSION | The clinic app is run and kept as the template sets it up                                                                                                                                               | ✅     |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/administration.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-011: Integrations and the API

**As a** practice whose intakes feed other tools,
**I want to** read the intakes through an API, post each one to another service, open them to an AI client and count the visits to the form,
**so that** the intakes reach the rest of our tools without a copy and paste.

**Status**: `[x]` Complete

**Area**: `INT` · **E2E Spec**: `specs/templates/client-intake/integrations-and-the-api.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-087            | INT-04 · the records API lists the intakes with their answers to a signed-in member, and nothing to a caller with no session                                             | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-088            | INT-07 · the toolbars above the intakes and the visits are library blocks, each a group of controls named after its table                                                | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-089            | INT-03 · the template posts each new intake to the address in CLINIC_WEBHOOK_URL                                                                                         | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-090            | INT-05 · the template opens its data to an AI client, a tool listing the intakes among the MCP tools                                                                     | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-091            | INT-06 · the template tracks its quick intake with Google Analytics once the visitor accepts its consent purpose, and loads nothing from Google before                   | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-111            | INT-04 · a practitioner makes his own API key, Practice reports, with Make an API key on the Account page, sees it once, and that key in x-api-key reads the six intakes | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-INT-REGRESSION | The intakes reach other systems as the template wires them                                                                                                               | ✅     |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/integrations-and-the-api.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-012: AI on the intakes

**As a** clinic team with many intakes and many questions from patients,
**I want to** ask an assistant about the intakes and let patients ask the clinic a question,
**so that** answers take a sentence rather than a search.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/client-intake/ai-on-the-intakes.spec.ts`

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                              | Status |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-092           | AI-04 · the template adds an Assistant page at /assistant that answers questions about the intakes, an agent only the admin and the practitioners may use              | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-093           | AI-05 · the template adds a public chat at /ask where a patient with no account asks the clinic a question and is answered, by a front-desk agent that reads no intake | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-AI-REGRESSION | The AI answers about the intakes as the template wires it                                                                                                              | ✅     |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/ai-on-the-intakes.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## US-TEMPLATE-CLIENT-INTAKE-013: Templates and starting points

**As a** person who sets up the clinic's forms and documents,
**I want to** find the other form templates and start from one, and have more than one document to sign,
**so that** a new form or a new document starts from something that works.

**Status**: `[x]` Complete

**Area**: `BLD` · **E2E Spec**: `specs/templates/client-intake/templates-and-starting-points.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                               | Status |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-CLIENT-INTAKE-094            | BLD-02 · the template tells, in the scaffold notes, where the other form templates are listed and how to start from one | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-095            | BLD-04 · the template ships a second document to sign, a privacy notice, beside the treatment consent                   | ✅     |
| APP-TEMPLATE-CLIENT-INTAKE-BLD-REGRESSION | The scaffold points at other starting points and documents to sign                                                      | ✅     |

### Implementation References

- Template config: `src/templates/client-intake/app.yaml`, `src/templates/client-intake/config/`
- E2E spec: `specs/templates/client-intake/templates-and-starting-points.spec.ts` (helpers in `specs/templates/client-intake/brightwell.ts`)

---

## Areas with no criterion

The area below has rows in scope, all at level `c`: none gets a story, and each sits in the same "Needs a capability" table.

| Row    | Capability                                                 | Gap record |
| ------ | ---------------------------------------------------------- | ---------- |
| MOB-01 | Filling and managing the intakes in a phone app of its own | DEC-1318   |
