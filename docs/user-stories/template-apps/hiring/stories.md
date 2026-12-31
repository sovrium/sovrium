# Hiring template — the Harbor & Co demo

> **Feature Area**: Templates - Hiring
> **Config**: `src/templates/hiring/app.yaml` (+ `config/`, `library/`, `seed/`), generated from `scripts/build/template-sources/overlays/hiring/` over the `forms` archetype
> **E2E Specs**: `specs/templates/hiring/hiring.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template hiring` scaffolds the hiring of a small team: three public forms that need no account (an application, a reference and an answer to an
offer), each filled in part from the link it was opened with, the table each form writes into, and
a pipeline of candidates that links the three, moved stage by stage by the hiring team. This file is
its behavioural contract: what a person who scaffolds the template, with or without its demo, must
be able to do, on which page, with which figures on the screen. Nothing here restates a pixel.

The demo is **Harbor & Co**, a fictional group of three harbour cafés hiring for the season. Elise
Moreau (admin) and Marc Duval (member) read the applications and move the candidates on. The seed
holds eight applications and the eight candidates made of them (one at each of the seven stages, and
one more), four references and two answers to offers; every interview slot in `seed/` is relative to
the day the seed runs, so `sovrium seed --today <day>` pins them.

What the template proves, and what it deliberately does not:

- It proves a process run with forms, built from configuration: a
  multi-step application whose role comes from the link (`?role=`) and whose source rides hidden
  (`?source=`), a question asked only when an earlier answer calls for it, a required file, a fit
  score worked out from the answers, and two follow-up forms opened from a mailed link
  (`?token=<key>`, a key drawn for that one link) that land linked to the right candidate without anyone picking them, though
  the person answering cannot read the candidates.
- It proves the forms feed one pipeline: an automation adds each application as a New candidate,
  another emails the referee when the candidate reaches Reference check, and a third moves the
  candidate to Hired or Declined when the offer is answered.
- It proves that a team leaving Fillout lands somewhere: the template scaffolds without its demo,
  says on each page what fills it, and takes a Fillout form through `sovrium import`.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That a
  multi-step form advances, a formula computes or an email action sends is proven by the platform's
  own stories; here it is proven that this template wires them where its storyline needs them.
- The rating control of a hosted form renders small; it is listed below.

### Two kinds of story

- **US-TEMPLATE-HIRING-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-HIRING-002 to 016** go beyond the storyline, one story per area (`VEW` to `OPS`),
  one criterion per row. A row is one capability of its area: one the template does (level `a`) has
  a passing criterion asserting what it does; one the engine does but the template does not (level
  `b`) has a pending criterion (`test.fixme`) saying what the template must add; one the engine cannot
  do (level `c`) has no criterion and sits in the story's "Needs a capability" table. Each
  criterion starts with its row id. The rule is in
  [`../README.md`](../README.md#stories-by-area).

### The seeded accounts

| Account                            | Role   | Password                            |
| ---------------------------------- | ------ | ----------------------------------- |
| `elise.moreau@harborandco.example` | admin  | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `marc.duval@harborandco.example`   | member | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed; the first administrator comes from `AUTH_ADMIN_*` and the demo accounts from
`seed/users.yaml`. A member reads every answer and moves candidates on; only an admin deletes.
Answering a form needs no account.

### Figures the seed must produce

| Figure                | Value                                                                                  |
| --------------------- | -------------------------------------------------------------------------------------- |
| Applications          | 8                                                                                      |
| Waiting for screening | 1 (the candidate at New)                                                               |
| Average fit score     | 6.3 (50 / 8 = 6.25; the score is 4 for café experience plus the years, up to 6)        |
| Hired                 | 1 (Mateo Rossi)                                                                        |
| Candidates by stage   | New 1 · Screening 1 · Interview 2 · Reference check 1 · Offer 1 · Hired 1 · Declined 1 |
| Candidates by role    | Barista 3 · Weekend server 2 · Shift lead 2 · Kitchen porter 1                         |
| References            | 4: three would rehire, one is not sure                                                 |
| Offer answers         | 2: Mateo Rossi accepted, Yuki Tanaka declined                                          |

Seeding loads the candidates from `seed/candidates.yaml`; it does not run the `add-candidate`
automation.

---

## US-TEMPLATE-HIRING-001: Hiring

The storyline: the Harbor & Co seasonal hiring demo, end to end. (The title is the template's name so
that this story keeps mapping to `specs/templates/hiring/hiring.spec.ts`.)

**As a** small team that wants to run its hiring on a server of its own,
**I want to** scaffold the template, seed it, send its application link to a stranger, see the
application become a candidate, send the reference and the offer forms with the candidate in their
link, and start the same app empty and bring my own Fillout form into it,
**so that** I can tell, without writing any configuration first, whether my forms, the process they
feed and their answers survive the move.

**Status**: `[x]` Complete

### Storyline

1. **A stranger applies** — the link of an opening carries `?role=Shift lead&source=flyer`; the
   role is already chosen, the CV is attached on the first step, the years of experience are asked
   only after the café experience is ticked, and the form ends on Thank you.
2. **The application is kept whole** — it holds every answer, the role and the hidden source from
   the link, the CV and a fit score; the candidate joins the pipeline as New, linked to it.
3. **Summary** — applications, candidates waiting for screening, the average fit score, the hires,
   a chart per question worth counting, the latest applications.
4. **The pipeline** — every candidate in a grid; one saved view per stage keeps only the candidates
   at that stage; By role groups them; the board shows the same candidates by stage.
5. **The reference** — moving a candidate to Reference check emails their referee the reference
   form with the candidate in the link; the referee is asked for a concern only when not sure they
   would rehire, and the reference lands linked to the candidate.
6. **The offer** — the candidate answers the offer from their own link; accepting asks a start date
   and a uniform size, declining a reason; an accepted offer moves the candidate to Hired.
7. **Roles** — Marc, a member, notes a candidate but cannot delete one, or an application.
8. **My form lands** — the same template scaffolded without its demo says what fills each page, and
   a Fillout form imported into it answers at its own address with its responses.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                                                         | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-001        | The template validates and boots, its sign-in page names the app Harbor & Co, every team page sends an anonymous visitor to sign in, the records API lists nothing to them, and the application, reference and offer forms answer anyone                                                                                                          | ✅     |
| APP-TEMPLATE-HIRING-002        | Both seeded accounts, the admin and the member, sign in and land on the Summary, whose sidebar leads to the candidates, the board, each form's answers and each form itself                                                                                                                                                                       | ✅     |
| APP-TEMPLATE-HIRING-003        | The Summary shows four figures read from the seed (8 applications, 1 waiting for screening, a 6.3 average fit score, 1 hired), a chart per counted question (stage, role, source, would rehire) and the latest applications                                                                                                                       | ✅     |
| APP-TEMPLATE-HIRING-004        | The Candidates grid lists the eight candidates with a count under its columns and a toolbar to search, filter by stage, export, import and add; each stage view keeps only the candidates at that stage, and By role groups them                                                                                                                  | ✅     |
| APP-TEMPLATE-HIRING-005        | A signed-out stranger who opens the application with ?role=Shift lead&source=flyer finds the role chosen, attaches a CV, is asked the years only after ticking café experience, and reaches Thank you; the application holds the role, the hidden source, the CV and a fit score of 10, and its candidate joins the pipeline as New, linked to it | ✅     |
| APP-TEMPLATE-HIRING-006        | Moving a candidate to Reference check emails their referee the reference form, its subject naming the candidate and its link carrying a key drawn at random for that link, recorded as sent, and not the candidate's id; with no mail server the email is written to the server log                                                               | ✅     |
| APP-TEMPLATE-HIRING-007        | A referee who is not signed in, opening the link mailed for a candidate (/forms/reference?token=<key>), is not asked for a concern when they would rehire, is asked and cannot send without it when not sure, and the reference lands linked to that candidate                                                                                    | ✅     |
| APP-TEMPLATE-HIRING-008        | A candidate who is not signed in, answering the link mailed to her (/forms/offer-acceptance?token=<key>), is asked a reason when declining and a start date and a uniform size when accepting; the accepted answer lands linked to her and moves her to Hired                                                                                     | ✅     |
| APP-TEMPLATE-HIRING-009        | A member edits a candidate's notes but cannot delete a candidate or an application: each delete answers 404 and the record is still there                                                                                                                                                                                                         | ✅     |
| APP-TEMPLATE-HIRING-010        | Scaffolded with --no-demo, the template carries no seed, validates and boots; the candidates and each form's answers page show their empty message with what fills them, the Summary reads zero with its charts' empty messages, and the three forms answer                                                                                       | ✅     |
| APP-TEMPLATE-HIRING-011        | A Fillout form fetched with sovrium import fetch and imported into the empty scaffold with --write --apply answers at its own /forms address with its three responses in their table, beside the template's own application                                                                                                                       | ✅     |
| APP-TEMPLATE-HIRING-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with a Fillout form imported into it                                                                                                                                                                                                                            | ✅     |

### Needs a capability

This row is what the template cannot do yet because the platform cannot. The template uses the
closest shipped equivalent meanwhile, and nothing here is asserted by its spec.

| Gap                                                           | What the template does meanwhile                                                                    | Capability needed                                                         |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| The 5-star rating control renders very small on a hosted form | The reference form's reliability question keeps the rating control, with its scale in the help text | The rating control takes the size of the other questions on a hosted form |

### Implementation Notes

- The spec boots `src/templates/hiring/app.yaml` itself and seeds it with
  `sovrium seed src/templates/hiring/app.yaml --today 2026-11-09` into a private data directory.
- Each stranger (the applicant, the referee, the candidate answering the offer) walks the form in a
  fresh browser context: no session and no draft are what a stranger has. Criteria that write put
  the seed back afterwards (the new application and the candidate made of it are deleted, the
  candidates moved are moved back, the reference and the offer answer are deleted), because several
  criteria share one booted app.
- The fit score is a formula column, `IF(worked_in_cafe, 4, 0) + LEAST(COALESCE(years_experience, 0), 6)`;
  the applicant's café experience and eight years give 4 + 6 = 10. The role and the source are the
  form's `prefill` of `$query.role` and `$query.source`; the source is a hidden field.
- The reference request is an email action. With `SMTP_HOST` unset, a server on a loopback address
  writes the whole message to its log ("Email not sent — SMTP not configured … the message
  follows"); the criterion reads the server's own output for the referee's address, the subject and
  the link `https://hiring.example/forms/reference?token=<key>`.
- The reference and the offer forms carry the link's key as a hidden text field filled from
  `$query.token`, and no candidate field: a hidden link filled from the address accepts only a
  record its submitter may read, and a referee who is not signed in reads no candidate. An
  automation on each new answer finds the candidate the key was sent for, links the answer to her
  (and, for the offer, moves her), or removes the answer when the key was sent for nobody, or for
  the other form (DEC-1825).
- Each mailed link is a row of a `candidate_links` table, readable by the hiring team alone, whose
  primary key is a `uuid`: the engine draws it at random when the email step creates the row, and
  that id is the link's key. The row names the candidate, the form and when it was sent; the
  criteria read the key from it, never from the candidate.
- The import criterion uses the pinned capture of the Fillout sandbox form ("Job application"),
  served by the fake vendor server; no spec calls Fillout. Fillout's API does not expose a form's
  pages, so the import brings it as one page; it adds the form and its `<form>_responses` table and
  no page, so the criterion reads the records API.
- Each toolbar's library block declares `role: toolbar`; the rendered page exposes it as a group
  named after its table ("Candidate controls"), which is what the spec reads.

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- Template sources: `scripts/build/template-sources/overlays/hiring/`, `scripts/build/template-sources/archetypes/forms/`
- Toolbars: `src/templates/hiring/library/block/`
- Seed: `src/templates/hiring/seed/`, `seed/users.yaml` for the two accounts
- E2E spec: `specs/templates/hiring/hiring.spec.ts`

---

## US-TEMPLATE-HIRING-002: Results and summary

**As a** hiring team that reads every answer its forms collect,
**I want to** browse, filter and open each application, and see on one summary how many came in and what they said,
**so that** I know where hiring stands without exporting the answers to a spreadsheet.

**Status**: `[~]` Partial

**Area**: `VEW` · **E2E Spec**: `specs/templates/hiring/results-and-summary.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                        | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-HIRING-012            | VEW-01 · the Applications grid lists the eight applications, keeps those of the role picked and opens one in a drawer                                                                            | ✅     |
| APP-TEMPLATE-HIRING-013            | VEW-02 · the Summary counts the applications and charts the answers worth counting, by role and by what the referees said                                                                        | ✅     |
| APP-TEMPLATE-HIRING-014            | VEW-03 · the template adds a Form analytics section to the Summary with the applications the form received and their completion rate, read from the form analytics                               | ⏳     |
| APP-TEMPLATE-HIRING-015            | VEW-04 · the template adds a Drop-off by step chart to the Summary, how many applicants stop at each of the four steps                                                                           | ⏳     |
| APP-TEMPLATE-HIRING-016            | VEW-06 · the template shares a summary of the applications by role at /forms/application/results with the café managers, accounts with the viewer role, and the hiring team, and with no visitor | ✅     |
| APP-TEMPLATE-HIRING-122            | FRM-57 · the template shows the hiring team each quiz taker with her score on a Quiz answers page, which a café owner cannot open                                                                | ✅     |
| APP-TEMPLATE-HIRING-VEW-REGRESSION | The results and the summary the template ships                                                                                                                                                   | ✅     |

### Needs a capability

| Row    | Capability                                    | Gap record |
| ------ | --------------------------------------------- | ---------- |
| VEW-05 | The answers of an application left unfinished | unrecorded |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/results-and-summary.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-003: Editing and printing answers

**As a** member of the hiring team who keeps the answers tidy,
**I want to** correct an application, delete one with what was made of it, and print one as a PDF,
**so that** the record of each candidate stays right and can leave the app on paper.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/hiring/editing-and-printing-answers.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                               | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-017            | REC-01 · Elise corrects the city on an application from its drawer, and the correction is saved                                                                         | ✅     |
| APP-TEMPLATE-HIRING-018            | REC-02 · an admin deletes an application from the More actions menu of its drawer                                                                                       | ✅     |
| APP-TEMPLATE-HIRING-019            | REC-03 · the template adds Print applications to the Applications page, opening the print document of every application, one per page, which the browser saves as a PDF | ✅     |
| APP-TEMPLATE-HIRING-REC-REGRESSION | Answers are corrected, deleted and printed as the template wires them                                                                                                   | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/editing-and-printing-answers.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-004: Questions, steps and rules

**As a** team that hires through forms it sends to strangers,
**I want to** ask every kind of question in short steps, with rules that show a question only when it applies, a link that fills part of the form, checks on each answer and a thank-you at the end,
**so that** applicants, referees and candidates answer in a few minutes and every answer lands complete.

**Status**: `[~]` Partial

**Area**: `FRM` · **E2E Spec**: `specs/templates/hiring/questions-steps-and-rules.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                        | Status |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-020            | FRM-01 · the three forms answer at their own address with no account, and every application sent is kept                                                                                                                         | ✅     |
| APP-TEMPLATE-HIRING-021            | FRM-02 · the application asks a name, an email entered as an email, a phone number and a reason in a few lines                                                                                                                   | ✅     |
| APP-TEMPLATE-HIRING-022            | FRM-03 · the application asks the role as one choice, the times as several and the café experience as a checkbox                                                                                                                 | ✅     |
| APP-TEMPLATE-HIRING-023            | FRM-06 · the offer answer asks the start date on a calendar once the offer is accepted                                                                                                                                           | ✅     |
| APP-TEMPLATE-HIRING-024            | FRM-11 · the application takes the CV as a file, a PDF, a Word file or a photo up to 10 MB, and says so                                                                                                                          | ✅     |
| APP-TEMPLATE-HIRING-025            | FRM-14 · the application asks where the applicant lives as a question of its own, an address, and an optional one                                                                                                                | ✅     |
| APP-TEMPLATE-HIRING-026            | FRM-21 · the candidate's key in the link rides as a hidden field on the reference and the offer forms; the candidate is never asked, and neither form carries one, even when an id is typed into the link                        | ✅     |
| APP-TEMPLATE-HIRING-027            | FRM-22 · the application opened with ?role=Weekend server has that role already chosen                                                                                                                                           | ✅     |
| APP-TEMPLATE-HIRING-028            | FRM-25 · the offer answer asks the start date and the uniform size only when accepted, and a reason only when declined                                                                                                           | ✅     |
| APP-TEMPLATE-HIRING-029            | FRM-27 · the application does not move on while a required answer is missing, and names each one                                                                                                                                 | ✅     |
| APP-TEMPLATE-HIRING-030            | FRM-28 · the application runs in four steps, Step 1 of 4 above the first, with Previous and Next                                                                                                                                 | ✅     |
| APP-TEMPLATE-HIRING-031            | FRM-32 · a sent form ends on its own Thank you page and message                                                                                                                                                                  | ✅     |
| APP-TEMPLATE-HIRING-032            | FRM-33 · the application heads each step and explains a question in a line of help under it                                                                                                                                      | ✅     |
| APP-TEMPLATE-HIRING-033            | FRM-36 · the forms wear the template theme, its Geist type and its primary colour on the buttons                                                                                                                                 | ✅     |
| APP-TEMPLATE-HIRING-034            | FRM-43 · the forms set a trap for robots, an answer filling the hidden trap field is refused and kept nowhere                                                                                                                    | ✅     |
| APP-TEMPLATE-HIRING-035            | FRM-58 · the application passes the WCAG 2.1 AA checks                                                                                                                                                                           | ✅     |
| APP-TEMPLATE-HIRING-036            | FRM-07 · the reference form asks the referee how reliable the candidate was, from one to five stars                                                                                                                              | ✅     |
| APP-TEMPLATE-HIRING-037            | FRM-08 · the template asks the referee how likely they would recommend the candidate, on a scale from 0 to 10 with its ends named                                                                                                | ✅     |
| APP-TEMPLATE-HIRING-038            | FRM-12 · the template has the candidate sign the offer answer with a drawn signature                                                                                                                                             | ✅     |
| APP-TEMPLATE-HIRING-039            | FRM-15 · the template asks on the role step the hourly rate the applicant hopes for, in euros                                                                                                                                    | ✅     |
| APP-TEMPLATE-HIRING-040            | FRM-16 · the template asks for a cover letter in formatted text, with bold and lists, on the experience step                                                                                                                     | ✅     |
| APP-TEMPLATE-HIRING-041            | FRM-17 · the template takes a voice note on the experience step, recorded in the browser or picked as an audio file, and a workflow writes its transcript into the application                                                   | ✅     |
| APP-TEMPLATE-HIRING-042            | FRM-20 · the template lets a member of the team, on its staff referral form, pick from a list the candidate already in the pipeline the referral is about                                                                        | ✅     |
| APP-TEMPLATE-HIRING-043            | FRM-23 · the template shows on the role step the availability points of an applicant, one for each time slot she can work, worked out as she answers                                                                             | ✅     |
| APP-TEMPLATE-HIRING-044            | FRM-24 · the template sends a Kitchen porter applicant from the role step straight to the reference step                                                                                                                         | ✅     |
| APP-TEMPLATE-HIRING-045            | FRM-26 · the template quotes the name signed on the offer answer on its Thank you page                                                                                                                                           | ✅     |
| APP-TEMPLATE-HIRING-046            | FRM-31 · the template adds a staff referral form at /forms/staff-referral that only a signed-in member of the team opens                                                                                                         | ✅     |
| APP-TEMPLATE-HIRING-047            | FRM-34 · the template shows a short video of the cafés on the first step of the application                                                                                                                                      | ✅     |
| APP-TEMPLATE-HIRING-048            | FRM-37 · the template shows the Harbor & Co logo at the top of each form                                                                                                                                                         | ✅     |
| APP-TEMPLATE-HIRING-049            | FRM-39 · the template leaves the Built with Sovrium badge off its public forms                                                                                                                                                   | ✅     |
| APP-TEMPLATE-HIRING-050            | FRM-40 · the template offers its application in French, opened from a link asking for French                                                                                                                                     | ✅     |
| APP-TEMPLATE-HIRING-051            | FRM-41 · the template keeps last summer application at /forms/summer-2026, closed since 30 September 2026 with the message Our summer team is complete                                                                           | ✅     |
| APP-TEMPLATE-HIRING-052            | FRM-42 · the template refuses a second application from an email address that already applied                                                                                                                                    | ✅     |
| APP-TEMPLATE-HIRING-053            | FRM-44 · the template lets an applicant save the application and finish it later from a link sent by email                                                                                                                       | ✅     |
| APP-TEMPLATE-HIRING-054            | FRM-45 · the template lets a candidate change the offer answer after sending it, from a link on the Thank you page                                                                                                               | ✅     |
| APP-TEMPLATE-HIRING-055            | FRM-46 · the template emails the hiring team on each new application, its subject naming the applicant and the role                                                                                                              | ✅     |
| APP-TEMPLATE-HIRING-056            | FRM-47 · the template emails the applicant that the application arrived                                                                                                                                                          | ✅     |
| APP-TEMPLATE-HIRING-057            | FRM-48 · the template sends its emails from the team address, Harbor & Co hiring at hiring@harborandco.example                                                                                                                   | ✅     |
| APP-TEMPLATE-HIRING-058            | FRM-54 · the template lets a referee correct the reference she sent from the private link the form gives her, and the reference already stored, linked to the candidate her key names, is updated rather than a second one added | ✅     |
| APP-TEMPLATE-HIRING-059            | FRM-55 · the template fills the café of a signed-in member on its staff referral form from her own row of the team table                                                                                                         | ✅     |
| APP-TEMPLATE-HIRING-060            | FRM-56 · the template asks a candidate who accepts her social security number and keeps it encrypted in the database, read back by nobody                                                                                        | ✅     |
| APP-TEMPLATE-HIRING-061            | FRM-57 · the template adds a barista quiz at /forms/barista-quiz that grades the answers on the server and shows the taker her score on the screen it ends on                                                                    | ⏳     |
| APP-TEMPLATE-HIRING-062            | FRM-63 · the template asks its barista quiz one question at a time and moves on as soon as an answer is picked                                                                                                                   | ✅     |
| APP-TEMPLATE-HIRING-100            | FRM-05 · the template lists the four roles of the application in a new order at each visit, so no role is always offered first                                                                                                   | ✅     |
| APP-TEMPLATE-HIRING-101            | FRM-09 · the template asks a referee to rate the candidate on punctuality, teamwork and care for guests as one grid, from Poor to Excellent                                                                                      | ✅     |
| APP-TEMPLATE-HIRING-102            | FRM-10 · the template asks a candidate to rank the three cafés, Old Port, Lighthouse and Fish Market, from first choice to last                                                                                                  | ✅     |
| APP-TEMPLATE-HIRING-104            | FRM-04 · the template asks every applicant the drink they make best as a choice of four pictures, Espresso, Flat white, Cappuccino and Filter, on the role step                                                                  | ✅     |
| APP-TEMPLATE-HIRING-105            | FRM-29 · the template opens the application on a welcome screen, its Start button leading to the first question                                                                                                                  | ✅     |
| APP-TEMPLATE-HIRING-106            | FRM-30 · the template ends the application on a page reviewing every answer, each with a Change button, before it is sent                                                                                                        | ✅     |
| APP-TEMPLATE-HIRING-FRM-REGRESSION | The three forms ask, check and end as the template declares them                                                                                                                                                                 | ✅     |

### Needs a capability

| Row    | Capability                                        | Gap record          |
| ------ | ------------------------------------------------- | ------------------- |
| FRM-13 | Taking a payment on a form                        | DEC-285 (by design) |
| FRM-50 | Checking that an email address really exists      | unrecorded          |
| FRM-52 | Reminders to people who left a form unfinished    | unrecorded          |
| FRM-60 | Round-robin and group interview bookings          | unrecorded          |
| FRM-62 | Rescheduling and reminders for a booked interview | unrecorded          |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/questions-steps-and-rules.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-005: Workflows after an answer

**As a** hiring team whose forms start the next step on their own,
**I want to** have each answer add the candidate, ask for the reference at the right stage, wait for an approval and give the interviewer a task,
**so that** nobody copies an answer by hand from one place to the next.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/hiring/workflows-after-an-answer.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                          | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-063            | AUT-01 · an application, however it arrives, adds its candidate to the pipeline as New, linked to it                               | ✅     |
| APP-TEMPLATE-HIRING-064            | AUT-02 · the reference request goes only when a candidate reaches Reference check, a move to Offer sends nothing                   | ✅     |
| APP-TEMPLATE-HIRING-065            | AUT-03 · the template waits for an admin to approve each accepted offer before the welcome email goes to the new hire              | ✅     |
| APP-TEMPLATE-HIRING-066            | AUT-04 · the template adds a Tasks table and gives the interviewer a Prepare the interview task when a candidate reaches Interview | ✅     |
| APP-TEMPLATE-HIRING-AUT-REGRESSION | The workflows that follow an answer, as the template declares them                                                                 | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/workflows-after-an-answer.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-006: Sharing and publishing forms

**As a** team that has to put its forms in front of people,
**I want to** send a form by email, list the openings on a public page, place the application on the cafés' own site and address, and share it with a picture or a QR code,
**so that** the people we hire find the form wherever they look for work.

**Status**: `[x]` Complete

**Area**: `APP` · **E2E Spec**: `specs/templates/hiring/sharing-and-publishing-forms.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                       | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-067            | APP-01 · the board shows the candidates in a column per stage, Hired and Declined folded, and a card opens its candidate                                                                        | ✅     |
| APP-TEMPLATE-HIRING-068            | APP-07 · the reference request emails the referee by name with a link to the reference form for that candidate                                                                                  | ✅     |
| APP-TEMPLATE-HIRING-069            | APP-02 · the template adds a public Careers page at /careers listing each opening with a link to its application                                                                                | ✅     |
| APP-TEMPLATE-HIRING-070            | APP-03 · the template lets the application open on the cafés own website: the application opts in to embedding, and the scaffold notes give the launcher snippet and SOVRIUM_FORM_EMBED_ORIGINS | ✅     |
| APP-TEMPLATE-HIRING-071            | APP-04 · the template tells, in the scaffold notes, how to serve the forms at the cafés own address, jobs.harborandco.example                                                                   | ✅     |
| APP-TEMPLATE-HIRING-072            | APP-05 · the template gives the application a share image and title, read in the page Open Graph tags                                                                                           | ✅     |
| APP-TEMPLATE-HIRING-073            | APP-06 · the template adds the QR code of the application link to the Summary, drawn from the form own QR code, to print for the café windows                                                   | ✅     |
| APP-TEMPLATE-HIRING-074            | APP-08 · the template shows a cookie notice on its public pages, with Accept all and Refuse all, and remembers the choice                                                                       | ✅     |
| APP-TEMPLATE-HIRING-APP-REGRESSION | The forms are shared and the pipeline published as the template declares them                                                                                                                   | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/sharing-and-publishing-forms.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-007: Working as a team

**As a** hiring team of several people,
**I want to** read the same answers as my colleagues and discuss a candidate beside the record,
**so that** the decision about a candidate is made together, in one place.

**Status**: `[x]` Complete

**Area**: `COL` · **E2E Spec**: `specs/templates/hiring/working-as-a-team.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                        | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-075            | COL-01 · a member of the team reads every application and reference, while sign-up stays closed to anyone else   | ✅     |
| APP-TEMPLATE-HIRING-076            | COL-02 · the template adds comments to the candidate drawer, so the team discusses a candidate beside the record | ✅     |
| APP-TEMPLATE-HIRING-COL-REGRESSION | The team works on the answers as the template allows it                                                          | ✅     |

### Needs a capability

| Row    | Capability                                      | Gap record |
| ------ | ----------------------------------------------- | ---------- |
| COL-03 | Several people filling one application together | unrecorded |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/working-as-a-team.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-008: Access and sign-in

**As a** admin who decides who reads what,
**I want to** protect each account with a second factor, keep the interview notes to the interviewers and the referees' addresses to the admins, and fill a staff form from the account signed in,
**so that** an applicant's data is read only by the people who need it.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/hiring/access-and-sign-in.spec.ts`

The criterion of FRM-49 (a staff referral given after a sign-in by a mailed link) sits here, beside the sign-in it rests on: the forms story holds fifty criteria, the most one story takes.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                              | Status |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-077            | ACC-01 · the template lets a member turn on two-step sign-in herself on its Two-step sign-in page, with a key for an authenticator app and its first code                                                                                                                                                                              | ✅     |
| APP-TEMPLATE-HIRING-078            | ACC-03 · the template adds an Interviewers group, and only its members read the interview notes on a candidate: Marc reads them once Elise puts him in the group                                                                                                                                                                       | ✅     |
| APP-TEMPLATE-HIRING-079            | ACC-04 · the template shows the referee email to admins only, a member reads the candidates without it                                                                                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-HIRING-080            | ACC-05 · the template fills the staff referral form with the email of the account signed in                                                                                                                                                                                                                                            | ✅     |
| APP-TEMPLATE-HIRING-103            | ACC-02 · the template requires the accountant role to enrol a second factor: until Paul does, the API answers him 404 and every page sends him to /security                                                                                                                                                                            | ✅     |
| APP-TEMPLATE-HIRING-107            | FRM-49 · the template takes a staff referral only from a member signed in with a link mailed to her address, so the referral is confirmed by her address                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-HIRING-117            | ACC-04 · the template links an answer to the reference or the offer form to a candidate only through the key its link carries: an answer whose key is nobody's, or that carries none, is taken out and changes nothing, whatever id is typed beside it; every answer is acknowledged alike, and the link the template sent still works | ✅     |
| APP-TEMPLATE-HIRING-118            | ACC-04 · the template gives the accountant the answers to the offers and a New hires page, and no application, reference or candidate                                                                                                                                                                                                  | ✅     |
| APP-TEMPLATE-HIRING-119            | ACC-04 · the template lets a café owner read the applications and the pipeline, while the references, the offer answers, the interviews and the tasks stay with the hiring team                                                                                                                                                        | ✅     |
| APP-TEMPLATE-HIRING-120            | ACC-04 · the template gives the accountant the accepted offers only: the API answers him no declined offer and no reason, signature or link key, and New hires has no Declined tab                                                                                                                                                     | ✅     |
| APP-TEMPLATE-HIRING-121            | ACC-04 · the template takes the accountant from the app's address to his New hires page, never to a page he may not read                                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-HIRING-123            | ACC-04 · the template lets a café owner read the team's comments on a candidate, each author shown by name only, and write none                                                                                                                                                                                                        | ✅     |
| APP-TEMPLATE-HIRING-125            | ACC-04 · the template mails each link with a key of its own: the reference link and the offer link of one candidate carry different keys, and an answer to one form sent with the key of the other is taken out and moves nobody                                                                                                       | ✅     |
| APP-TEMPLATE-HIRING-126            | ACC-04 · the template draws the key of each mailed link at random when it sends the link, with no secret to configure: two referees mailed in the same moment get two unrelated random keys                                                                                                                                            | ✅     |
| APP-TEMPLATE-HIRING-ACC-REGRESSION | The team signs in and reads what its role and group allow                                                                                                                                                                                                                                                                              | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/access-and-sign-in.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-009: Administration

**As a** admin who runs the app for the cafés,
**I want to** know who changed what, keep the data on our own machine, keep AI off until we choose it, offer single sign-on and list our forms in one place,
**so that** the app is ours to run and to account for.

**Status**: `[x]` Complete

**Area**: `ADM` · **E2E Spec**: `specs/templates/hiring/administration.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                            | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-HIRING-081            | ADM-02 · a change to a candidate is kept in the activity log, on the record it changed                                                                                                                                               | ✅     |
| APP-TEMPLATE-HIRING-082            | ADM-05 · the app keeps its database and uploaded files in the data directory it is started with, on the machine it runs on                                                                                                           | ✅     |
| APP-TEMPLATE-HIRING-083            | ADM-07 · the app runs no AI unless a provider is named, and the scaffold says AI stays off until AI_PROVIDER is set                                                                                                                  | ✅     |
| APP-TEMPLATE-HIRING-084            | ADM-01 · the template offers single sign-on on its sign-in page, a Sign in with SSO button, once the operator gives the identity provider certificate in HARBOR_SSO_CERT, named in its .env.example                                  | ✅     |
| APP-TEMPLATE-HIRING-085            | ADM-04 · the template adds a Forms page at /all-forms listing its forms, a link to each one a person opens herself, a sentence saying how the two sent from a candidate reach their reader, and the applications counted on a figure | ✅     |
| APP-TEMPLATE-HIRING-086            | ADM-06 · the template tells, in the scaffold notes, how to keep every uploaded CV in an S3 bucket rather than on the server                                                                                                          | ✅     |
| APP-TEMPLATE-HIRING-ADM-REGRESSION | The app is run and kept as the template sets it up                                                                                                                                                                                   | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/administration.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-010: Integrations and the API

**As a** team whose answers feed other tools,
**I want to** keep each candidate linked to the answer it came from, read the answers through an API, post them to another service and make a document of an accepted offer,
**so that** the answers reach the payroll, the planning and the archive without a copy and paste.

**Status**: `[x]` Complete

**Area**: `INT` · **E2E Spec**: `specs/templates/hiring/integrations-and-the-api.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                  | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-087            | INT-02 · each candidate keeps a link to the application it came from, the same name and email                                                              | ✅     |
| APP-TEMPLATE-HIRING-088            | INT-04 · the records API lists the applications with their answers to a signed-in member, and nothing to a caller with no session                          | ✅     |
| APP-TEMPLATE-HIRING-089            | INT-03 · the template posts each new application to the address in HIRING_WEBHOOK_URL                                                                      | ✅     |
| APP-TEMPLATE-HIRING-090            | INT-06 · the template tells, in the scaffold notes, how another app is registered to read the applications through OAuth                                   | ✅     |
| APP-TEMPLATE-HIRING-091            | INT-07 · the template puts the Meta Pixel and Google Ads conversion tracking on its barista quiz, loaded only once a visitor accepts the marketing cookies | ✅     |
| APP-TEMPLATE-HIRING-092            | INT-08 · the template keeps each uploaded CV in the organisation own S3 bucket once the operator names it, its .env.example naming the bucket              | ✅     |
| APP-TEMPLATE-HIRING-093            | INT-09 · the template makes an offer letter PDF for each accepted offer, attached to the offer answer                                                      | ✅     |
| APP-TEMPLATE-HIRING-124            | INT-04 · the template lets a member of the team create her own API key on her account page, shown once, and her script reads the records she reads with it | ✅     |
| APP-TEMPLATE-HIRING-INT-REGRESSION | The answers reach other systems as the template wires them                                                                                                 | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/integrations-and-the-api.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-011: AI in the workflows

**As a** hiring team reading many applications a week,
**I want to** have an AI step summarise each application into the candidate's notes,
**so that** I know who an applicant is before I open the whole application.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/hiring/ai-in-the-workflows.spec.ts`

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                     | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-094           | AI-02 · the template has an AI step write a short summary of each application into the notes of its candidate | ✅     |
| APP-TEMPLATE-HIRING-AI-REGRESSION | The AI step summarises each application as the template wires it                                              | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/ai-in-the-workflows.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-012: Copies, templates and versions

**As a** person who sets up the forms of the team,
**I want to** start from this template, make a new form from one of its own and go back to an earlier version of a form,
**so that** a new form costs a copy, and a mistake costs an undo.

**Status**: `[x]` Complete

**Area**: `BLD` · **E2E Spec**: `specs/templates/hiring/copies-templates-and-versions.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                             | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-095            | BLD-02 · the template is listed by sovrium templates and scaffolds with or without its demo                                           | ✅     |
| APP-TEMPLATE-HIRING-096            | BLD-03 · the template tells, in the scaffold notes, how to make another form by copying one of its own                                | ✅     |
| APP-TEMPLATE-HIRING-097            | BLD-04 · the template tells, in the scaffold notes, how to go back to an earlier version of a form from the history the watcher keeps | ✅     |
| APP-TEMPLATE-HIRING-BLD-REGRESSION | The template is a starting point to copy from                                                                                         | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/copies-templates-and-versions.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-013: Import and export

**As a** team leaving a hosted form tool,
**I want to** take every answer out as a file and bring forms in from the other form tools,
**so that** the move in and out of the app never loses an answer.

**Status**: `[x]` Complete

**Area**: `OPS` · **E2E Spec**: `specs/templates/hiring/import-and-export.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-HIRING-098            | OPS-01 · Export CSV above the applications downloads every application, a row each, with its answers                     | ✅     |
| APP-TEMPLATE-HIRING-099            | OPS-02 · the template tells, in the scaffold notes, how to bring a Typeform, a Jotform or a Google Forms form across too | ✅     |
| APP-TEMPLATE-HIRING-OPS-REGRESSION | The answers leave the app as the template lets them                                                                      | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/import-and-export.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-014: Repeated rows of answers

**As a** team that hires through forms it sends to strangers,
**I want to** ask the same few questions once per past job, as many rows as the applicant needs,
**so that** her work history arrives as records I can read and filter, not as one block of text.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/hiring/repeated-rows-of-answers.spec.ts`

The FRM rows outgrew US-TEMPLATE-HIRING-004, which holds fifty criteria: the rows asked several
times in one application are criteria of this story.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                 | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-108             | FRM-18 · the template asks for past jobs on the experience step as rows of an employer, a role and the years, a row added with Add a past job, and keeps each row as a past job linked to the application | ✅     |
| APP-TEMPLATE-HIRING-ROWS-REGRESSION | The application keeps every row of answers it asks for                                                                                                                                                    | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/repeated-rows-of-answers.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-015: Questions side by side

**As a** team that hires through forms it sends to strangers,
**I want to** set two short questions side by side on a computer and one under the other on a phone,
**so that** the first step of the application reads in fewer lines without crowding a small screen.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/hiring/questions-side-by-side.spec.ts`

The FRM rows outgrew US-TEMPLATE-HIRING-004, which holds fifty criteria: the layout of the
application's questions in columns is a criterion of this story.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                      | Status |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-109                | FRM-35 · the template sets the email and the phone number side by side on the first step of the application, each half the row, one under the other on a phone | ✅     |
| APP-TEMPLATE-HIRING-COLUMNS-REGRESSION | The application lays its questions out in columns as the template declares them                                                                                | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/questions-side-by-side.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-016: Addresses, locations and the form look

**As a** team that hires through forms it sends to strangers,
**I want to** ask where an applicant lives as one address she can pick from suggestions, take the
place she will travel from off her device, ask the time she starts and the dates she is away, and
give the application a look of its own,
**so that** her address arrives whole and spelled right, and the form reads as ours.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/hiring/addresses-locations-and-the-form-look.spec.ts`

The FRM rows outgrew US-TEMPLATE-HIRING-004, which holds fifty criteria: the address, the
location, the start time and the dates away, and the application's own look are criteria of this story.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                          | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-110               | FRM-38 · the template draws the application in a shape of its own through its classes, its send button a pill and its answer boxes square                                                          | ✅     |
| APP-TEMPLATE-HIRING-111               | FRM-51 · the template asks where the applicant lives as an address in its parts, suggested by the geocoder its .env.example names in GEOCODER_URL                                                  | ✅     |
| APP-TEMPLATE-HIRING-112               | FRM-19 · the template asks on the first step where the applicant will travel from to the cafés, as a location her device fills with Use my location                                                | ✅     |
| APP-TEMPLATE-HIRING-114               | FRM-06 · the template asks on the role step the time the applicant can start on her first day, as a time, and the dates she is away this summer, as one range, and keeps both with the application | ✅     |
| APP-TEMPLATE-HIRING-115               | FRM-14 · the template asks where the applicant lives as one address question in its parts, street, city, region, postal code and country, and keeps the parts together with the application        | ✅     |
| APP-TEMPLATE-HIRING-PLACES-REGRESSION | The application asks an address, a location and wears its own look as the template declares them                                                                                                   | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/addresses-locations-and-the-form-look.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)

---

## US-TEMPLATE-HIRING-017: Booking an interview

**As a** team that hires through forms it sends to strangers,
**I want to** let a shortlisted applicant pick an interview time from our free hours, shown in her
own time zone,
**so that** nobody trades emails to find a slot and two applicants never get the same one.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/hiring/booking-an-interview.spec.ts`

The FRM rows outgrew US-TEMPLATE-HIRING-004, which holds fifty criteria: the interview booking is
a criterion of this story.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                 | Status |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HIRING-113                | FRM-59 · the template lets a shortlisted applicant book a 20-minute interview at /forms/book-an-interview, offered the hiring team’s free times in Paris hours shown in her own time zone | ✅     |
| APP-TEMPLATE-HIRING-116                | FRM-61 · the template names the hiring manager's calendar feed, so an interview slot she is busy in is not offered                                                                        | ✅     |
| APP-TEMPLATE-HIRING-BOOKING-REGRESSION | The interview form offers and books the times the template declares                                                                                                                       | ✅     |

### Implementation References

- Template config: `src/templates/hiring/app.yaml`, `src/templates/hiring/config/`
- E2E spec: `specs/templates/hiring/booking-an-interview.spec.ts` (helpers in `specs/templates/hiring/harbor.ts`)
