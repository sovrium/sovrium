# Registrations template — the Riverside Makers demo

> **Feature Area**: Templates - Registrations
> **Config**: `src/templates/registrations/app.yaml` (+ `config/`, `library/`, `seed/`), generated from `scripts/build/template-sources/overlays/registrations/` over the `forms` archetype
> **E2E Specs**: `specs/templates/registrations/registrations.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template registrations` scaffolds the sign-ups of a small team that runs
sessions: a public form in sections that needs no account, the sheet its answers
land in, the sessions people sign up for with their seats and a waitlist, and a summary of the
answers question by question. This file is its behavioural contract: what a person who scaffolds
the template, with or without its demo, must be able to do, on which page, with which figures on
the screen. Nothing here restates a pixel.

The demo is **Riverside Makers**, a fictional community makerspace running weekend workshops in
woodworking and electronics. Sam Achebe (admin) and Priya Nair (member) plan the sessions, read the
registrations and check people in at the door; Jo Okoye and Lena Brandt came to a workshop, and
sign in only to say how it went. The seed holds four sessions, seven registrations, two group
requests and two answers to the feedback form. Seven is one more than a page needs: the Summary has
to show a full session with someone waiting for it, and two tracks of unequal size. Every
session date in `seed/` is relative to the day the seed runs, so `sovrium seed --today <day>` pins
them.

What the template proves, and what it deliberately does not:

- It proves sign-ups taken in steps, built from configuration: a public form
  in sections with Back and Next, a jump that depends on an answer (Electronics skips the
  woodworking section), a grid question asked one row at a time and required only of the track
  that sees it, a choice question whose options come from another table with the seats each one
  has left, one confirmation page, and an automation that puts a registration for a full date on
  its waitlist instead of refusing it.
- It proves what happens after the form is sent: a freed seat goes to the person who has waited
  longest, each registration is posted to a tool of the team's own, and the registrations are
  deleted after two years.
- It proves that one app keeps several forms, each open to the right people: the public
  registration, a group registration behind a shared password, a feedback form behind a mailed
  sign-in link, and a draft only an admin sees.
- It proves that a team bringing its form from another tool lands somewhere: the template
  scaffolds without its demo, says on each page where registrations come from, and takes a Google
  form or a Tally form, with its responses, through `sovrium import`.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That
  a multi-step form jumps, a rollup counts or a chart groups is proven by the platform's own
  stories; here it is proven that this template wires them where its storyline needs them.
- A date question narrowed by an earlier answer is not here yet: it is a platform capability this
  template needs, listed below, and the template uses the closest shipped equivalent meanwhile.

### Two kinds of story

- **US-TEMPLATE-REGISTRATIONS-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-REGISTRATIONS-002 to 011** go beyond the storyline, one story per area that has a
  criterion, one criterion per row. A row is one capability of its area: one the template does
  (level `a`) has a passing criterion asserting what it does; one the engine does but the template
  does not (level `b`) has a pending criterion (`test.fixme`) saying what the template must add; one
  the engine cannot do (level `c`) has no criterion and sits in the story's "Needs a capability"
  table. Each criterion starts with its row id. The rule is in
  [`../README.md`](../README.md#stories-by-area).

### The seeded accounts

| Account                               | Role     | Password                                                                         |
| ------------------------------------- | -------- | -------------------------------------------------------------------------------- |
| `sam.achebe@riverside-makers.example` | admin    | `SOVRIUM_SEED_PASSWORD` (seed-time)                                              |
| `priya.nair@riverside-makers.example` | member   | `SOVRIUM_SEED_PASSWORD` (seed-time)                                              |
| `jo.okoye@mail.example`               | attendee | `SOVRIUM_SEED_PASSWORD`, or a link mailed to the address                         |
| `lena.brandt@mail.example`            | attendee | `SOVRIUM_SEED_PASSWORD`, or a link mailed to the address                         |
| `sheet-feed@riverside-makers.example` | member   | `SOVRIUM_SEED_PASSWORD`; the account the spreadsheet feed reads as, not a person |

Sign-up is closed; the first administrator comes from `AUTH_ADMIN_*` and the demo accounts from
`seed/users.yaml`. A member reads every registration, checks people in and plans sessions; only an
admin deletes. An attendee answers the feedback form and reads no registration. Registering needs no
account.

### Figures the seed must produce

Seeded with `--today 2026-11-09`, a Monday:

| Figure                 | Value                                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registrations          | 7                                                                                                                                                                                   |
| Confirmed              | 6                                                                                                                                                                                   |
| On the waitlist        | 1 (Kwame Boateng, for the electronics bench)                                                                                                                                        |
| Seats left             | 20 (5 + 0 + 7 + 8, over the four open sessions)                                                                                                                                     |
| Seats by session       | Woodworking basics · 14 Nov: 3 of 8 taken · Intro to electronics · 14 Nov: 2 of 2 taken, 1 waiting · Woodworking basics · 21 Nov: 1 of 8 · Soldering for beginners · 28 Nov: 0 of 8 |
| Registrations by track | Woodworking 4 · Electronics 3                                                                                                                                                       |
| Tool experience        | Hand saw: Some 3, Confident 1 · Chisel: Never used 3, Some 1 · Router: Never used 3, Some 1                                                                                         |
| Accessibility notes    | 2: Marcus Hale's, still to read, and Tomasz Wrona's, already read                                                                                                                   |
| Group requests         | 2                                                                                                                                                                                   |
| Workshop feedback      | 2                                                                                                                                                                                   |

The waitlisted registration is seeded as such; seeding does not run the `waitlist-when-full`
automation.

---

## US-TEMPLATE-REGISTRATIONS-001: Registrations

The storyline: the Riverside Makers workshop registration demo, end to end. (The title is the template's name so that this
story keeps mapping to `specs/templates/registrations/registrations.spec.ts`.)

**As a** small team that runs sessions people sign up for, on a server of its own,
**I want to** scaffold the template, seed it, send its registration form to a stranger, watch a
full date take their name on its waitlist, then read the registrations as a summary and a sheet,
check people in, give a freed seat to the next in line, and start the same app empty and bring my own
form from Google Forms or Tally, with its answers, into it,
**so that** I can tell, without writing any configuration first, whether my forms and their
responses survive the move.

**Status**: `[x]` Complete

### Storyline

1. **A stranger registers** — the form asks about them first; Electronics jumps past the
   woodworking section, Woodworking asks how well they know three tools, one row at a time; the
   date question lists each open session with the seats it has left, and the form ends on You are
   registered.
2. **A full date still takes the name** — registering for the full electronics bench is accepted,
   then put on its waitlist by an automation; a date with seats left stays Confirmed and takes a
   seat.
3. **Summary** — registrations, confirmed, waiting and seats left; the seats by session; the split
   by track; one chart per row of the tool grid; the accessibility notes still to read.
4. **The sheet and its views** — every registration in a sheet, the Waitlist, the Accessibility
   notes and the registrations by session; a row opens the whole registration in a drawer, titled
   by the person's name, with Previous and Next.
5. **The sessions** — every workshop with its seats taken and waiting, and the same on a calendar.
6. **Roles** — Priya, a member, checks someone in but cannot delete a registration; Sam, the admin,
   can.
7. **A seat is freed** — someone cancels, Priya opens the workshop and offers the free seat: the
   person who has waited longest is confirmed and told by email.
8. **My form lands** — the same template scaffolded without its demo says where registrations come
   from, and a Google form or a Tally form imported into it answers at its own address with its
   responses.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                    | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-001        | Validates, boots, names Riverside Makers on sign-in, guards the team pages, and answers the form to anyone                                                                                   | ✅     |
| APP-TEMPLATE-REGISTRATIONS-002        | Sam and Priya each sign in and land on the Summary, whose sidebar leads to the registrations, the workshops and the calendar, and whose header opens the form in a new tab                   | ✅     |
| APP-TEMPLATE-REGISTRATIONS-003        | The Summary counts 7 registrations, 6 confirmed, 1 waiting and 20 seats left, shows the seats by session, a chart for the track and per tool, and the one unread note                        | ✅     |
| APP-TEMPLATE-REGISTRATIONS-004        | The Registrations sheet lists the seven answers, its Waitlist view keeps only the one person waiting, Accessibility notes keeps the two notes and By session groups the rows                 | ✅     |
| APP-TEMPLATE-REGISTRATIONS-005        | A registration opens in a drawer titled by the person name, and Next and Previous step through its neighbours                                                                                | ✅     |
| APP-TEMPLATE-REGISTRATIONS-006        | The Sessions grid lists the four workshops with their seats taken and waiting counted, and the Calendar shows them in their month                                                            | ✅     |
| APP-TEMPLATE-REGISTRATIONS-007        | Picking Electronics skips the woodworking step, and picking Woodworking asks the tool grid, one required question per tool                                                                   | ✅     |
| APP-TEMPLATE-REGISTRATIONS-008        | The date question offers each open session, soonest first, with the seats it has left or that it is full                                                                                     | ✅     |
| APP-TEMPLATE-REGISTRATIONS-009        | A respondent who picks the full electronics bench is registered, then put on its waitlist                                                                                                    | ✅     |
| APP-TEMPLATE-REGISTRATIONS-010        | A respondent who picks a session with seats left is Confirmed, the session counts one more seat taken, and their note joins the notes to read                                                | ✅     |
| APP-TEMPLATE-REGISTRATIONS-011        | A member checks someone in but cannot delete a registration (404), and an admin deletes one                                                                                                  | ✅     |
| APP-TEMPLATE-REGISTRATIONS-012        | The --no-demo scaffold validates, boots, says each page is empty and where registrations come from, and the form answers                                                                     | ✅     |
| APP-TEMPLATE-REGISTRATIONS-013        | A Google form fetched and imported into the empty scaffold with --write --apply answers at its own address, its responses loaded, beside the template form                                   | ✅     |
| APP-TEMPLATE-REGISTRATIONS-070        | When someone cancels, a member presses Offer the free seat on the workshop and the person who has waited longest is confirmed and told by email; with no free seat the press changes nothing | ✅     |
| APP-TEMPLATE-REGISTRATIONS-071        | A Tally form fetched and imported into the empty scaffold with --write --apply answers at its own address, its three submissions loaded, beside the template form                            | ✅     |
| APP-TEMPLATE-REGISTRATIONS-REGRESSION | The Riverside Makers storyline runs end to end, then starts empty and imports a form from Google Forms and one from Tally                                                                    | ✅     |

### Needs a capability

These rows are what the template cannot do yet because the platform cannot. The template uses the
closest shipped equivalent meanwhile, and nothing here is asserted by its spec.

| Gap                                                                                                                                                                                                                                                                                                                                                                           | What the template does meanwhile                                                                                                                                                                       | Capability needed                                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An `optionsSource` cannot be filtered by an earlier answer of the same form, so the date question lists every open session whatever the track picked, and a woodworker may pick an electronics date                                                                                                                                                                           | The date question lists all four open sessions, each named by its title, so the track shows in the choice; the sheet's By session view lets an organiser spot a mismatch                               | An `optionsSource` filter whose value is an earlier answer of the same form (for example `value: $answer.track`), re-read when that answer changes                                              |
| A public results summary (VEW-07, APP-TEMPLATE-REGISTRATIONS-020) needs every principal of its audience to be able to read the bound table                                                                                                                                                                                                                                    | No public summary: the template declares no `results` and no `/results` link, and the team reads the figures on the Summary page behind a sign-in; 020 stays pending                                   | A results summary whose audience reads only the counts and shares it publishes                                                                                                                  |
| A quiz result released to each respondent of a public form (FRM-25, APP-TEMPLATE-REGISTRATIONS-062)                                                                                                                                                                                                                                                                           | The safety check is graded and kept to the team: `quiz.release` is left out and an organiser ticks Reviewed on the Safety checks page; 062 stays pending                                               | A respondent's own result page that reads her own submission by its private link                                                                                                                |
| A matrix question can write only a `json` column, and the record sheet draws a `json` column as a raw text box of the stored object, so the team reads the electronics grid as `{"Soldering": "Some", …}`. A field has no way to stay out of the sheet but `recordFields`, which drops the sheet's tabs, Comments and Activity, Previous and Next, Copy link and More actions | The grid keeps its `json` column (it is what makes FRM-09 a grid), its rows and answers valued in words so the stored object carries no machine key; the woodworking tools stay one select column each | A matrix answer drawn in the record sheet, the drawer and the grid as one line per row (the row label, then its answer), and edited there as the form draws it                                  |
| A hosted form page (`/forms/<name>`) draws no way back to the app and no account control, and the already-answered notice of `oneResponsePer` ignores `availability.closedPage`, so it offers no action; `access.redirectTo` returns the visitor to the form itself after sign-in. A signed-in member on a form page has no way out but the browser                           | The team's links to the forms open in a new tab, the members' evening description links back to its page, and its thank-you page offers Back to the members' evening                                   | A form `display` key naming a way back (a link and its label) drawn on the form, its closed and answered notices and its success page, and an account control on a form that asks for a sign-in |
| A signature question whose `statement` is a translation (`$t:`) shows the sentence in the visitor's language, but the signature stored on the registration keeps the key: `statement` reads `$t:registration.signStatement`, so the record does not say what the person agreed to                                                                                             | The question is shown and signed in the language of the form, and APP-TEMPLATE-REGISTRATIONS-074 asserts the signature and not the sentence stored with it                                             | The stored statement is the sentence as it was shown, in the language the form was read in, as a label already is                                                                               |

### Implementation Notes

- The spec boots `src/templates/registrations/app.yaml` itself and seeds it with
  `sovrium seed src/templates/registrations/app.yaml --today 2026-11-09` into a private data
  directory. The four sessions fall on Saturday 14, 21 and 28 November; the calendar criterion
  pins the browser clock to the seed day so the month view opens on November.
- Each respondent registers in a fresh browser context: no session and no draft are what a
  stranger has. Criteria that write (the two registrations, the member's check-in, the admin's
  duplicate, the freed seat) put the seed back afterwards, because several criteria share one booted app.
- The seats are counted, never typed: `seats_taken` and `on_waitlist` are rollups of the
  registrations by status, `seats_left` and the date question's `choice_label` are formulas over
  them. The `waitlist-when-full` automation reads the session after the registration is written,
  so a registration that takes one seat too many is the one moved to Waitlisted.
- A row of the sheet opens its drawer from the Name cell; the status, check-in and note cells are
  edited in place, so a click there selects the cell rather than opening the drawer.
- The import criteria use two pinned captures of three responses each, served by the fake vendor
  server: Google Forms ("Workshop sign-up", under `GOOGLE_TOKEN`) and Tally ("Event registration",
  under `TALLY_TOKEN`); no spec calls either vendor. An import adds the form and its
  `<form>_responses` table; it adds no page, so the criteria read the records API.
- The freed seat is offered from the action at the foot of the workshop's drawer, which asks for a
  confirmation. The criterion gives the person waiting an address of its own, because the mail
  catcher is shared by every test, and puts the seeded one back.

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- Template sources: `scripts/build/template-sources/overlays/registrations/`, `scripts/build/template-sources/archetypes/forms/`
- Toolbars: `src/templates/registrations/library/block/`
- Seed: `src/templates/registrations/seed/`, `seed/users.yaml` for the accounts
- E2E spec: `specs/templates/registrations/registrations.spec.ts`

---

## US-TEMPLATE-REGISTRATIONS-002: Reading the responses

**As a** team reading the answers to its form,
**I want to** see the responses summed up and charted, one by one, in a sheet of their own and as a file, print them all and show the respondents a summary,
**so that** I understand the answers as well as I did in the responses tab.

**Status**: `[~]` Partial

**Area**: `VEW` · **E2E Spec**: `specs/templates/registrations/reading-the-responses.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                        | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-014            | VEW-01 · the Summary counts the responses, and one response opens in its drawer with its answers                                 | ✅     |
| APP-TEMPLATE-REGISTRATIONS-015            | VEW-02 · the Summary charts the tracks, the tool experience and the seats, and a new response moves its figures                  | ✅     |
| APP-TEMPLATE-REGISTRATIONS-016            | VEW-03 · the responses land in a sheet of their own, where a member checks a person in                                           | ✅     |
| APP-TEMPLATE-REGISTRATIONS-017            | VEW-04 · Export CSV above the sheet downloads every response                                                                     | ✅     |
| APP-TEMPLATE-REGISTRATIONS-018            | VEW-06 · the admin deletes a response, which a member is answered 404 for                                                        | ✅     |
| APP-TEMPLATE-REGISTRATIONS-019            | VEW-05 · the template adds a Print all button above the sheet that opens every registration in a print document                  | ✅     |
| APP-TEMPLATE-REGISTRATIONS-020            | VEW-07 · the template publishes a summary of the answers at /results that a visitor with no account reads, the tracks counted    | ⏳     |
| APP-TEMPLATE-REGISTRATIONS-064            | VEW-03 · the template publishes a view of the registrations at a keyed address a spreadsheet links to, which a moved key unlinks | ✅     |
| APP-TEMPLATE-REGISTRATIONS-065            | VEW-06 · the admin checks every response on the sheet and deletes them at once, which a member is not offered                    | ✅     |
| APP-TEMPLATE-REGISTRATIONS-VEW-REGRESSION | The responses are read as a summary, a sheet and a file                                                                          | ✅     |

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- E2E spec: `specs/templates/registrations/reading-the-responses.spec.ts` (helpers in `specs/templates/registrations/riverside.ts`)

---

## US-TEMPLATE-REGISTRATIONS-003: An accessible form

**As a** respondent who uses a screen reader,
**I want to** answer a form whose every question is named and whose page passes the accessibility checks,
**so that** I can register on my own, like anyone else.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/registrations/an-accessible-form.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                 | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-021            | REC-01 · the registration form names every question for a screen reader and passes the WCAG 2.1 AA checks | ✅     |
| APP-TEMPLATE-REGISTRATIONS-REC-REGRESSION | The form is usable with a screen reader                                                                   | ✅     |

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- E2E spec: `specs/templates/registrations/an-accessible-form.spec.ts` (helpers in `specs/templates/registrations/riverside.ts`)

---

## US-TEMPLATE-REGISTRATIONS-004: Questions, sections and settings

**As a** organiser building a registration form,
**I want to** ask every kind of question in sections that follow the answers, check and require what matters, and set the form up with prefill, copies, edits, limits, a closing date, drafts, a quiz, a signature, a second language and formatted text,
**so that** the form I move over asks what mine asked and behaves the way mine behaved.

**Status**: `[~]` Partial

**Area**: `FRM` · **E2E Spec**: `specs/templates/registrations/questions-sections-and-settings.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                 | Status |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-022            | FRM-01 · the form answers at its own address with no account, and a response sent there lands in the sheet as Confirmed                                                                   | ✅     |
| APP-TEMPLATE-REGISTRATIONS-023            | FRM-02 · the form fits a phone screen with nothing running off its side                                                                                                                   | ✅     |
| APP-TEMPLATE-REGISTRATIONS-024            | FRM-03 · the form refuses an email answer that is not an email, and writes nothing                                                                                                        | ✅     |
| APP-TEMPLATE-REGISTRATIONS-025            | FRM-04 · the components question takes several of four answers, and the date question offers the four open sessions                                                                       | ✅     |
| APP-TEMPLATE-REGISTRATIONS-026            | FRM-12 · each section opens with its title, and the woodworking one with its description                                                                                                  | ✅     |
| APP-TEMPLATE-REGISTRATIONS-027            | FRM-13 · a woodworker goes from the tools to the date and never to the kit question                                                                                                       | ✅     |
| APP-TEMPLATE-REGISTRATIONS-028            | FRM-14 · the form refuses a response without a name, and a woodworker who leaves a tool unanswered                                                                                        | ✅     |
| APP-TEMPLATE-REGISTRATIONS-029            | FRM-16 · the form asks for the email first and keeps it on the registration                                                                                                               | ✅     |
| APP-TEMPLATE-REGISTRATIONS-030            | FRM-20 · the form tells the respondent which section of how many they are on, and moves on with each                                                                                      | ✅     |
| APP-TEMPLATE-REGISTRATIONS-031            | FRM-21 · after registering, the respondent reads You are registered and what happens if the date was full                                                                                 | ✅     |
| APP-TEMPLATE-REGISTRATIONS-032            | FRM-27 · the form runs at the cozy density, in the Geist face the platform hosts itself                                                                                                   | ✅     |
| APP-TEMPLATE-REGISTRATIONS-033            | FRM-06 · the template asks for a photo of the respondent project, as an image file                                                                                                        | ✅     |
| APP-TEMPLATE-REGISTRATIONS-034            | FRM-07 · the template asks how ready the respondent feels, on a scale from 1, Nervous, to 5, Ready                                                                                        | ✅     |
| APP-TEMPLATE-REGISTRATIONS-035            | FRM-08 · the template asks the respondent to rate their last workshop out of five stars                                                                                                   | ✅     |
| APP-TEMPLATE-REGISTRATIONS-036            | FRM-10 · the template asks the time of day the respondent can arrive                                                                                                                      | ✅     |
| APP-TEMPLATE-REGISTRATIONS-037            | FRM-11 · the template shows a YouTube video on the woodworking section and a picture of the kit with the components question                                                              | ✅     |
| APP-TEMPLATE-REGISTRATIONS-038            | FRM-15 · the template lets a link prefill the form, the track read from the address                                                                                                       | ✅     |
| APP-TEMPLATE-REGISTRATIONS-039            | FRM-17 · the template emails each respondent a copy of their registration                                                                                                                 | ✅     |
| APP-TEMPLATE-REGISTRATIONS-040            | FRM-18 · the template lets a respondent change their answers from a link on the thank-you page                                                                                            | ✅     |
| APP-TEMPLATE-REGISTRATIONS-041            | FRM-19 · the template takes one answer per member to the members evening, and one registration per email and session                                                                      | ✅     |
| APP-TEMPLATE-REGISTRATIONS-042            | FRM-22 · the template sets a closing date on the form and says on it when registrations close                                                                                             | ✅     |
| APP-TEMPLATE-REGISTRATIONS-043            | FRM-23 · the template lets a stranger save the registration and finish it later, and keeps a member answer to the members evening as she types                                            | ✅     |
| APP-TEMPLATE-REGISTRATIONS-044            | FRM-24 · the template grades the safety check as a quiz, and two right answers score 2 on the check, which keeps both answers                                                             | ✅     |
| APP-TEMPLATE-REGISTRATIONS-045            | FRM-28 · the template lists what to bring as a bulleted list in the form description                                                                                                      | ✅     |
| APP-TEMPLATE-REGISTRATIONS-059            | FRM-05 · the template lists the electronics components in a new order at each visit, so no component is always offered first                                                              | ✅     |
| APP-TEMPLATE-REGISTRATIONS-060            | FRM-09 · the template asks electronics newcomers how well they know three skills as one grid, each row answered Never, Some or Confident, and keeps the grid on the registration          | ✅     |
| APP-TEMPLATE-REGISTRATIONS-062            | FRM-25 · the template adds a safety check graded as a quiz, whose result page waits until an organiser ticks the check, then shows the score and the right answer of each question missed | ⏳     |
| APP-TEMPLATE-REGISTRATIONS-063            | FRM-26 · the template opens the safety check in full screen behind a Start the quiz button, says each time a newcomer leaves it, and keeps the count on the check                         | ✅     |
| APP-TEMPLATE-REGISTRATIONS-066            | FRM-04 · the template asks how the respondent heard of the workshop, with a Somewhere else choice whose typed answer is kept                                                              | ✅     |
| APP-TEMPLATE-REGISTRATIONS-067            | FRM-16 · the template files an answer to the members evening under the account that sent it, with no email typed                                                                          | ✅     |
| APP-TEMPLATE-REGISTRATIONS-068            | FRM-21 · the template offers Register someone else on the thank-you page, which opens the form again empty                                                                                | ✅     |
| APP-TEMPLATE-REGISTRATIONS-069            | FRM-27 · the template heads the form with the workbench photo above its title, on every section                                                                                           | ✅     |
| APP-TEMPLATE-REGISTRATIONS-072            | FRM-29 · the utm_source and ref of the link are kept with the registration as hidden fields, never asked                                                                                  | ✅     |
| APP-TEMPLATE-REGISTRATIONS-073            | FRM-30 · the form asks for an optional phone number, country code first, and keeps it on the registration                                                                                 | ✅     |
| APP-TEMPLATE-REGISTRATIONS-074            | FRM-31 · someone registering can sign the workshop rules on the last section, optional, and the signature is kept on the registration                                                     | ✅     |
| APP-TEMPLATE-REGISTRATIONS-075            | FRM-32 · the form reads in German when its link ends in ?lang=de                                                                                                                          | ✅     |
| APP-TEMPLATE-REGISTRATIONS-FRM-REGRESSION | A stranger answers the form, section by section, and the answers are checked                                                                                                              | ✅     |

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- E2E spec: `specs/templates/registrations/questions-sections-and-settings.spec.ts` (helpers in `specs/templates/registrations/riverside.ts`)

---

## US-TEMPLATE-REGISTRATIONS-005: Notifications of new responses

**As a** organiser who must know when someone registers,
**I want to** be emailed for each new response, and have every email leave from our own address,
**so that** nobody has to watch the sheet to know a registration came in, and people recognise who writes to them.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/registrations/notifications-of-new-responses.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-046            | AUT-01 · the template emails the workshop lead each time someone registers                                                               | ✅     |
| APP-TEMPLATE-REGISTRATIONS-077            | AUT-02 · the emails leave from the makerspace, Riverside Makers at hello@riverside-makers.example, whatever sender the mail server names | ✅     |
| APP-TEMPLATE-REGISTRATIONS-AUT-REGRESSION | The team hears of each new response                                                                                                      | ✅     |

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- E2E spec: `specs/templates/registrations/notifications-of-new-responses.spec.ts` (helpers in `specs/templates/registrations/riverside.ts`)

---

## US-TEMPLATE-REGISTRATIONS-006: Sharing and embedding the form

**As a** organiser sharing the form,
**I want to** embed the form in our website, share it by a short link that shows its picture, and see where people give up,
**so that** people reach the form where they already are, and I know what to make shorter.

**Status**: `[~]` Partial

**Area**: `APP` · **E2E Spec**: `specs/templates/registrations/sharing-and-embedding-the-form.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                     | Status |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-047            | APP-01 · the template tells, in the scaffold notes and its .env.example, how to embed the form in the makerspace website with SOVRIUM_FORM_EMBED_ORIGINS and the embed script | ✅     |
| APP-TEMPLATE-REGISTRATIONS-048            | APP-02 · the template adds a short link, /register, that leads to the form                                                                                                    | ✅     |
| APP-TEMPLATE-REGISTRATIONS-078            | APP-03 · the analytics count, for the registration form, the visits completed and the time a visit took                                                                       | ⏳     |
| APP-TEMPLATE-REGISTRATIONS-079            | APP-04 · the analytics show the step where people give up, over the four steps of the registration form                                                                       | ⏳     |
| APP-TEMPLATE-REGISTRATIONS-080            | APP-05 · a link to the form shared in a message or a post shows its title and its picture                                                                                     | ✅     |
| APP-TEMPLATE-REGISTRATIONS-APP-REGRESSION | The form is shared by a short link and embedded where people are                                                                                                              | ✅     |

Notes on the pending criteria of this story (DEC-1582, DEC-1584):

- **078 and 079 are level `c`.** The form analytics answer the completion time and each step's
  drop-off as a constant `0`, so neither figure is measured, and the two criteria stay pending until
  the engine measures them. The template declares nothing for it: the count of visits, the completion
  rate and the names of the four steps are already there.

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- E2E spec: `specs/templates/registrations/sharing-and-embedding-the-form.spec.ts` (helpers in `specs/templates/registrations/riverside.ts`)

---

## US-TEMPLATE-REGISTRATIONS-007: Who may answer

**As a** organiser deciding who may answer,
**I want to** keep the form open to anyone with its link, keep the answers behind an account, and offer forms only members, invited groups or people who came may answer,
**so that** the right people answer, and only the team reads the answers.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/registrations/who-may-answer.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                        | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-049            | ACC-01 · anyone with its link answers the form, while the sheet and the workshops ask for an account                             | ✅     |
| APP-TEMPLATE-REGISTRATIONS-050            | ACC-02 · the template adds a members evening form that only signed-in members with a riverside-makers.example address may answer | ✅     |
| APP-TEMPLATE-REGISTRATIONS-076            | ACC-03 · the group registration opens only with the shared password the team gave, read from GROUP_REGISTRATION_PASSWORD         | ✅     |
| APP-TEMPLATE-REGISTRATIONS-087            | ACC-04 · someone who came to a workshop signs in with a mailed link to give feedback, and reads no registration                  | ✅     |
| APP-TEMPLATE-REGISTRATIONS-ACC-REGRESSION | The form is open, the answers are not                                                                                            | ✅     |

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- E2E spec: `specs/templates/registrations/who-may-answer.spec.ts` (helpers in `specs/templates/registrations/riverside.ts`)

---

## US-TEMPLATE-REGISTRATIONS-008: Security and organising forms

**As a** admin who answers for the answers collected,
**I want to** know how the accounts, the answers and the uploaded files are protected and how long they are kept, and keep several forms in one app,
**so that** the forms meet what my organisation asks of where personal data lives.

**Status**: `[~]` Partial

**Area**: `ADM` · **E2E Spec**: `specs/templates/registrations/security-and-organising-forms.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                  | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-051            | ADM-01 · the template tells, in the scaffold notes, how the answers are encrypted with SOVRIUM_ENCRYPTION_KEY and how to check uploaded files for malware                                                  | ⏳     |
| APP-TEMPLATE-REGISTRATIONS-052            | ADM-03 · the template tells, in the scaffold notes, how to keep another form beside this one, with a sheet of its own                                                                                      | ✅     |
| APP-TEMPLATE-REGISTRATIONS-061            | ADM-02 · the template tells, in the scaffold notes and its .env.example, how to turn file questions off with SOVRIUM_FORM_FILE_UPLOADS=off, and its dataProtection rule refuses a card number in an answer | ✅     |
| APP-TEMPLATE-REGISTRATIONS-081            | ADM-04 · a member of the team can protect the account with an authenticator app                                                                                                                            | ✅     |
| APP-TEMPLATE-REGISTRATIONS-082            | ADM-05 · the template keeps a registration for two years after it was submitted, then removes it                                                                                                           | ✅     |
| APP-TEMPLATE-REGISTRATIONS-083            | ADM-06 · the All forms page lists every form with its link, and counts the registrations                                                                                                                   | ✅     |
| APP-TEMPLATE-REGISTRATIONS-086            | ADM-07 · the form for younger makers stays a draft: a visitor finds no form there, and an admin previews it under the draft notice                                                                         | ✅     |
| APP-TEMPLATE-REGISTRATIONS-ADM-REGRESSION | The answers are protected, and the forms kept in order                                                                                                                                                     | ✅     |

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- E2E spec: `specs/templates/registrations/security-and-organising-forms.spec.ts` (helpers in `specs/templates/registrations/riverside.ts`)

---

## US-TEMPLATE-REGISTRATIONS-009: Scripts, add-ons and reporting

**As a** team that extended its forms,
**I want to** add pieces from a library, run a script on the answers from a button, and pass each registration to another tool or an AI client,
**so that** what I added around the form keeps working.

**Status**: `[x]` Complete

**Area**: `INT` · **E2E Spec**: `specs/templates/registrations/scripts-add-ons-and-reporting.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                 | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-053            | INT-02 · the toolbars above the registrations and the workshops are blocks of the app library, each shown above its sheet | ✅     |
| APP-TEMPLATE-REGISTRATIONS-054            | INT-01 · the template adds a Send reminders button to a workshop that runs a script emailing its registrants              | ✅     |
| APP-TEMPLATE-REGISTRATIONS-084            | INT-04 · each new registration is posted to the address in REGISTRATIONS_WEBHOOK_URL, without the accessibility note      | ✅     |
| APP-TEMPLATE-REGISTRATIONS-085            | INT-05 · an AI client connected over MCP finds a tool that reads the registrations                                        | ✅     |
| APP-TEMPLATE-REGISTRATIONS-INT-REGRESSION | The app extends with library blocks and reaches other tools                                                               | ✅     |

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- E2E spec: `specs/templates/registrations/scripts-add-ons-and-reporting.spec.ts` (helpers in `specs/templates/registrations/riverside.ts`)

---

## US-TEMPLATE-REGISTRATIONS-010: Summaries with AI

**As a** organiser with many open answers,
**I want to** ask for a summary of the open answers,
**so that** I read what people wrote in a minute, with a provider I choose.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/registrations/summaries-with-ai.spec.ts`

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                         | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-056           | AI-02 · the template adds an Assistant page where the team asks for a summary of the open answers | ✅     |
| APP-TEMPLATE-REGISTRATIONS-AI-REGRESSION | The open answers are summarised for the team                                                      | ✅     |

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- E2E spec: `specs/templates/registrations/summaries-with-ai.spec.ts` (helpers in `specs/templates/registrations/riverside.ts`)

---

## US-TEMPLATE-REGISTRATIONS-011: Templates and form defaults

**As a** organiser starting a new form,
**I want to** start from a template and from the defaults my forms always use,
**so that** a new form never starts from a blank page.

**Status**: `[~]` Partial

**Area**: `BLD` · **E2E Spec**: `specs/templates/registrations/templates-and-form-defaults.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                      | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-REGISTRATIONS-057            | BLD-02 · the template tells, in the scaffold notes, how to start another form app from this one and where the other starting points are listed | ⏳     |
| APP-TEMPLATE-REGISTRATIONS-058            | BLD-03 · each of the template’s six forms starts with the honeypot and the answer limit every form carries, declaring nothing about spam       | ✅     |
| APP-TEMPLATE-REGISTRATIONS-BLD-REGRESSION | A new form starts from a template and from the defaults                                                                                        | ✅     |

### Implementation References

- Template config: `src/templates/registrations/app.yaml`, `src/templates/registrations/config/`
- E2E spec: `specs/templates/registrations/templates-and-form-defaults.spec.ts` (helpers in `specs/templates/registrations/riverside.ts`)
