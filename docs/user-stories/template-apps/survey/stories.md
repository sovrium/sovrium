# Survey template — the Northlight demo

> **Feature Area**: Templates - Survey
> **Config**: `src/templates/survey/app.yaml` (+ `config/`, `library/`, `seed/`), generated from `scripts/build/template-sources/overlays/survey/` over the `forms` archetype
> **E2E Specs**: `specs/templates/survey/survey.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template survey` scaffolds a survey and its results for a small team: a
public survey that asks its questions step by step, one per step, and needs no account, the table its
answers land in, a summary built from those answers, a grid of every response with saved views, and
a panel of the respondents who agreed to a follow-up interview, with a calendar of the interviews
booked. This file is its behavioural contract: what a person who scaffolds the template, with or
without its demo, must be able to do, on which page, with which figures on the screen. Nothing here restates a pixel.

The demo is **Northlight**, a fictional research-tools start-up asking product teams how they learn
from their users. Iris Okafor (admin) and Kofi Mensah (member) read the answers and book the
interviews. The seed holds six completed surveys and a panel of four; every interview slot in
`seed/` is relative to the day the seed runs, so `sovrium seed --today <day>` pins them.

What the template proves, and what it deliberately does not:

- It proves a survey asked one question at a time, built from configuration: a public survey,
  step by step, with a rule (the email is asked only of a volunteer), a hidden field filled from the
  link (`?utm_source=`), a score worked out from the answers, one thank-you screen, and an
  automation that follows a volunteer up.
- It proves that a team leaving Typeform lands somewhere: the template scaffolds without its demo,
  says on each page where answers come from, and takes a Typeform survey through `sovrium import`.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That a
  multi-step form advances, a formula computes or a chart counts is proven by the platform's own
  stories; here it is proven that this template wires them where its storyline needs them.
- A drop-off report by question is not here yet: it is a platform capability this template needs,
  listed below.

### Two kinds of story

- **US-TEMPLATE-SURVEY-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-SURVEY-002 to 011** go beyond the storyline, one story per area (`VEW` to `BLD`),
  one criterion per row. A row is one capability of its area: one the template does (level `a`) has
  a passing criterion asserting what it does; one the engine does but the template does not (level
  `b`) has a pending criterion (`test.fixme`) saying what the template must add; one the engine cannot
  do (level `c`) has no criterion and sits in the story's "Needs a capability" table. Each
  criterion starts with its row id. The rule is in
  [`../README.md`](../README.md#stories-by-area).

### The seeded accounts

| Account                          | Role   | Password                            |
| -------------------------------- | ------ | ----------------------------------- |
| `iris.okafor@northlight.example` | admin  | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `kofi.mensah@northlight.example` | member | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed; the first administrator comes from `AUTH_ADMIN_*` and the demo accounts from
`seed/users.yaml`. A member reads every response and edits the panel; only an admin deletes.
Answering the survey needs no account.

### Figures the seed must produce

| Figure               | Value                                                                             |
| -------------------- | --------------------------------------------------------------------------------- |
| Responses            | 6                                                                                 |
| Average satisfaction | 3.3 (20 / 6, on a scale of 5)                                                     |
| Likely to recommend  | 7.3 (44 / 6, on a scale of 0 to 10)                                               |
| Joined the panel     | 4 responses, and 4 panelists                                                      |
| Responses by role    | UX researcher 2 · Product designer 1 · Product manager 1 · Engineer 1 · Founder 1 |
| Panelists by status  | Scheduled 2 · Invited 1 · Done 1                                                  |
| Interviews this week | 2, on the seed day + 2 and + 4 days; the one held 3 days before is last week      |

Seeding loads the panel from `seed/panel.yaml`; it does not run the `add-to-panel` automation.

---

## US-TEMPLATE-SURVEY-001: Survey

The storyline: the Northlight research survey demo, end to end. (The title is the template's name
so that this story keeps mapping to `specs/templates/survey/survey.spec.ts`.)

**As a** small team that wants to run its surveys on a server of its own,
**I want to** scaffold the template, seed it, send its survey to a stranger, then read the answers
as a summary and a grid, see the volunteers become a panel with their interviews on a calendar, and
start the same app empty and bring my own Typeform survey into it,
**so that** I can tell, without writing any configuration first, whether my surveys and their
answers survive the move.

**Status**: `[x]` Complete

### Storyline

1. **A stranger answers** — the survey link carries `?utm_source=community`; one question per step,
   with a Next on each; ticking the interview question shows the email question in place on that
   step, with her name, her company address and the interview consent beside it, so the step is
   the last for everyone; the survey sends the stranger back to the community.
2. **The answer is kept whole** — the response holds every answer, the source of the link and a
   score worked out from the answers; the volunteer joins the panel as Invited.
3. **Summary** — the number of responses, the average satisfaction and recommendation, how many
   joined the panel, a chart per question worth counting, the latest written pains.
4. **Responses and views** — every response in a grid; Joined the panel keeps the volunteers; By
   role groups them.
5. **The panel** — the volunteers by status, and the month's interviews on a calendar.
6. **Roles** — Kofi, a member, notes a panelist but cannot delete one, or a response.
7. **My survey lands** — the same template scaffolded without its demo says where answers come
   from, and a Typeform survey imported into it answers at its own address with its responses.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                                                                        | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SURVEY-001        | The template validates and boots, its sign-in page names the app Northlight, every team page sends an anonymous visitor to sign in, the records API lists nothing to them, and the survey at /forms/research-survey answers anyone                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-002        | Both seeded accounts, the admin and the member, sign in and land on the Summary, whose sidebar leads to the responses, every form, the study page placing the survey, the panelists, the interviews and the bookings                                                                                                                                             | ✅     |
| APP-TEMPLATE-SURVEY-003        | The Summary shows four figures read from the responses, beside the three of its funnel from response to interview, (6 responses, 3.3 average satisfaction, 7.3 likely to recommend, 4 joined the panel), a chart per counted question (role, team size, recommendation, source) and the latest written answers to the open question                              | ✅     |
| APP-TEMPLATE-SURVEY-004        | The Responses grid lists the six responses with a count under its columns, a toolbar to search, filter by role, export, import and add, and a Views switcher whose Joined the panel view keeps the four volunteers and whose By role view groups the rows                                                                                                        | ✅     |
| APP-TEMPLATE-SURVEY-005        | The Panelists grid lists the four volunteers, its By status view groups them, and the Interviews calendar opens on the month with every interview that has a slot, and none for a panelist still waiting for one                                                                                                                                                 | ✅     |
| APP-TEMPLATE-SURVEY-006        | A signed-out respondent who opens the survey with ?utm_source=community, answers every step, ticks the interview question and gives the name and email it then shows on the same step, and sends from that step, landing back on the community page; the response holds every answer, the source and a score of 13, and the volunteer joins the panel as Invited | ✅     |
| APP-TEMPLATE-SURVEY-007        | A respondent who leaves the interview question unticked never sees the email question and sends the survey from that last step, reaching Thanks for your time; the response has no email, and nobody joins the panel                                                                                                                                             | ✅     |
| APP-TEMPLATE-SURVEY-008        | A member edits a panelist's notes but cannot delete a panelist or a response: each delete answers 404 and the record is still there                                                                                                                                                                                                                              | ✅     |
| APP-TEMPLATE-SURVEY-009        | Scaffolded with --no-demo, the template carries no seed, validates and boots; the Responses and Panelists pages show their empty message with where answers come from, the Summary reads zero with its charts' empty messages, and the survey answers                                                                                                            | ✅     |
| APP-TEMPLATE-SURVEY-010        | A Typeform form fetched with sovrium import fetch and imported into the empty scaffold with --write --apply answers at its own /forms address with its four responses in their table, beside the template's own survey                                                                                                                                           | ✅     |
| APP-TEMPLATE-SURVEY-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with a Typeform survey imported into it                                                                                                                                                                                                                                        | ✅     |

### Needs a capability

These rows are what the template cannot do yet because the platform cannot. The template uses the
closest shipped equivalent meanwhile, and nothing here is asserted by its spec.

| Gap                                                                                                                                       | What the template does meanwhile                                                                                                                 | Capability needed                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `design.components.form.parts.label` does not reach the hosted `/forms/<name>` page, so the question text stays at its small default size | Questions read at the default label size                                                                                                         | The form `parts.label` design key styles the hosted form page as it styles a form on a page |
| Drop-off by question needs step analytics the summary cannot show on a page                                                               | The summary counts completed responses only                                                                                                      | Step-level form analytics (views and completions per step) readable by a page component     |
| `sovrium import` maps a Typeform with no groups to `multi-step` steps that each hold several questions, not one question per step         | An imported survey asks several questions per page; this app's own survey keeps one per step, apart from the email beside the interview question | The importer emits one step per question when the source form has no groups                 |

### Implementation Notes

- The spec boots `src/templates/survey/app.yaml` itself and seeds it with
  `sovrium seed src/templates/survey/app.yaml --today 2026-11-09` into a private data directory.
  2026-11-09 is a Monday, and the three interviews with a slot (two booked two and four days later,
  one held three days before) all fall in November 2026, the month the calendar opens on; the
  calendar criterion pins the browser clock to that day.
- The respondent walks the survey in a fresh browser context: an unticked checkbox, a cleared draft
  and no session are what a stranger has. Criteria that write (the two respondents, the member's
  note) put the seed back afterwards, deleting the panelist before its response, because several
  criteria share one booted app.
- The score is a formula column, `research_frequency + satisfaction * 2`; the respondent's 5 and 4
  give 13. The source is the form's `prefill` of `utm_source` from `$query.utm_source`.
- The import criterion uses the pinned capture of the Typeform sandbox form ("Where do you live"),
  served by the fake vendor server; no spec calls Typeform. The import adds the form and its
  `<form>_responses` table; it adds no page, so the criterion reads the records API.
- The toolbar's library block declares `role: toolbar`; the rendered page exposes it as a group
  named "Response controls", which is what the spec reads.

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- Template sources: `scripts/build/template-sources/overlays/survey/`, `scripts/build/template-sources/archetypes/forms/`
- Toolbars: `src/templates/survey/library/block/`
- Seed: `src/templates/survey/seed/`, `seed/users.yaml` for the two accounts
- E2E spec: `specs/templates/survey/survey.spec.ts`

---

## US-TEMPLATE-SURVEY-002: Results and the summary

**As a** research team reading the answers to its survey,
**I want to** read the responses one by one and as a table, take them out as a file, and see a summary per question, the survey's performance and its drop-off,
**so that** I know what respondents said and where they stopped without exporting anything.

**Status**: `[~]` Partial

**Area**: `VEW` · **E2E Spec**: `specs/templates/survey/results-and-the-summary.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                             | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SURVEY-011            | VEW-01 · the six responses read as a table, one by one in a drawer, and downloaded a row each                                                                                                                                         | ✅     |
| APP-TEMPLATE-SURVEY-012            | VEW-02 · the Summary counts the responses and charts each question worth counting, Responses by role across the page so at 1280 px each of the six roles is named under its bar, the bars 3:1 against their card in light and in dark | ✅     |
| APP-TEMPLATE-SURVEY-013            | VEW-03 · the survey own analytics, read by an admin, count the answers sent through it and give its completion rate                                                                                                                   | ⏳     |
| APP-TEMPLATE-SURVEY-014            | VEW-04 · the survey own analytics, read by an admin, give its drop-off for each of its eight steps                                                                                                                                    | ⏳     |
| APP-TEMPLATE-SURVEY-015            | VEW-06 · the template adds a From response to interview section to the Summary, the responses, the volunteers and the interviews done side by side                                                                                    | ✅     |
| APP-TEMPLATE-SURVEY-083            | VEW-05 · the template's notes say to run sovrium advise after a question is changed, and it gives the survey no form tip                                                                                                              | ✅     |
| APP-TEMPLATE-SURVEY-VEW-REGRESSION | The results and the summary the template ships                                                                                                                                                                                        | ✅     |

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- E2E spec: `specs/templates/survey/results-and-the-summary.spec.ts` (helpers in `specs/templates/survey/northlight.ts`)

---

## US-TEMPLATE-SURVEY-003: Accessibility of the survey

**As a** research team that wants everyone to be able to answer,
**I want to** a survey that passes the accessibility checks as shipped,
**so that** no respondent is left out by the form itself.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/survey/accessibility-of-the-survey.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                            | Status |
| ---------------------------------- | ---------------------------------------------------- | ------ |
| APP-TEMPLATE-SURVEY-016            | REC-01 · the survey passes the WCAG 2.1 AA checks    | ✅     |
| APP-TEMPLATE-SURVEY-REC-REGRESSION | The survey stays accessible as the template ships it | ✅     |

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- E2E spec: `specs/templates/survey/accessibility-of-the-survey.spec.ts` (helpers in `specs/templates/survey/northlight.ts`)

---

## US-TEMPLATE-SURVEY-004: Questions, logic and the look

**As a** team that asks strangers a few questions at a time,
**I want to** ask every kind of question one at a time, show a question only when an answer calls for it, score the answers, carry the source from the link, end where it fits and wear our own look,
**so that** respondents finish the survey and every answer lands complete.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/survey/questions-logic-and-the-look.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                         | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SURVEY-017            | FRM-01 · the survey answers anyone with no account, and every response sent is kept                                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-018            | FRM-02 · the survey opens on its title and a welcome line above the first question                                                                                                                                                                                                                | ✅     |
| APP-TEMPLATE-SURVEY-019            | FRM-03 · the survey asks the frequency on a scale from 1 to 7, Almost never to Every week, the pain as a free answer and the interview address as an email                                                                                                                                        | ✅     |
| APP-TEMPLATE-SURVEY-020            | FRM-04 · the survey asks the role as one choice of six, the methods as several and the interview as a yes or no box                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-021            | FRM-06 · the survey asks the satisfaction as a rating out of five                                                                                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-SURVEY-022            | FRM-07 · the survey asks how likely the respondent is to recommend the tools on a scale from 0 to 10, its ends told                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-023            | FRM-16 · the survey groups the interview question with the address it needs, on one step                                                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-SURVEY-024            | FRM-17 · the survey asks for an address only when the respondent agrees to an interview, and then needs it                                                                                                                                                                                        | ✅     |
| APP-TEMPLATE-SURVEY-025            | FRM-18 · each new response computes its score, the frequency plus twice the satisfaction                                                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-SURVEY-026            | FRM-20 · the source in the link rides as a hidden field on the last step, never asked                                                                                                                                                                                                             | ✅     |
| APP-TEMPLATE-SURVEY-027            | FRM-24 · the survey shows its progress out of twelve steps for every respondent, Step 1 of 12 then Step 2 of 12 once the role is answered, with Previous and Next                                                                                                                                 | ✅     |
| APP-TEMPLATE-SURVEY-028            | FRM-25 · the survey asks one question at a time, moved through with the keyboard                                                                                                                                                                                                                  | ✅     |
| APP-TEMPLATE-SURVEY-029            | FRM-30 · the survey refuses an answer that fills its hidden trap field, and keeps it nowhere                                                                                                                                                                                                      | ✅     |
| APP-TEMPLATE-SURVEY-030            | FRM-31 · the survey wears the template theme, its Geist type and its primary colour on the buttons                                                                                                                                                                                                | ✅     |
| APP-TEMPLATE-SURVEY-031            | FRM-32 · the survey and the team pages wear the same type and colours, one brand for the app                                                                                                                                                                                                      | ✅     |
| APP-TEMPLATE-SURVEY-032            | FRM-39 · a required question refuses to move on empty, and a free answer shows its placeholder                                                                                                                                                                                                    | ✅     |
| APP-TEMPLATE-SURVEY-033            | FRM-10 · the template asks, on a step of its own, the date the respondent last ran a study                                                                                                                                                                                                        | ✅     |
| APP-TEMPLATE-SURVEY-034            | FRM-11 · the template takes a file of the respondent research plan on the pain step                                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-035            | FRM-13 · the template asks a volunteer to sign the interview consent on the panel step, shown with its words once the interview is ticked                                                                                                                                                         | ✅     |
| APP-TEMPLATE-SURVEY-036            | FRM-14 · the template takes a short video as an answer on the pain step                                                                                                                                                                                                                           | ✅     |
| APP-TEMPLATE-SURVEY-037            | FRM-19 · the template recalls the role given earlier in the satisfaction question                                                                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-SURVEY-038            | FRM-21 · the template ends a respondent who declines the interview on an ending of their own, Thanks for your time                                                                                                                                                                                | ✅     |
| APP-TEMPLATE-SURVEY-039            | FRM-22 · the template sends a respondent from the community link to the community page once the survey is sent                                                                                                                                                                                    | ✅     |
| APP-TEMPLATE-SURVEY-040            | FRM-23 · the template adds a research maturity quiz at /forms/research-maturity that scores the answers and ends by the score                                                                                                                                                                     | ✅     |
| APP-TEMPLATE-SURVEY-041            | FRM-26 · the template lets a respondent who is not signed in save the survey with Save and continue later and finish it from a link sent by email, the draft kept at its step and nothing stored as a response                                                                                    | ✅     |
| APP-TEMPLATE-SURVEY-042            | FRM-28 · the template keeps last year survey at /forms/research-survey-2025, closed since 31 December 2025, its page showing its closed notice and an answer sent to it refused 403, and this year survey declares a response limit                                                               | ✅     |
| APP-TEMPLATE-SURVEY-043            | FRM-29 · the template takes one answer per browser on its survey, a browser that has answered seeing You have already answered this form in its place                                                                                                                                             | ✅     |
| APP-TEMPLATE-SURVEY-044            | FRM-33 · the template sets the survey in a typeface of its own, Inter                                                                                                                                                                                                                             | ✅     |
| APP-TEMPLATE-SURVEY-045            | FRM-34 · the template leaves the Built with Sovrium badge off its survey                                                                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-SURVEY-046            | FRM-35 · the template offers its survey in French, read from a link that asks for French, ?lang=fr, and its study page at /fr/study in French around the survey in French, while a browser asking for French gets /study, the Summary and the Panelists in English with no redirect               | ✅     |
| APP-TEMPLATE-SURVEY-047            | FRM-36 · the survey sets no cookie and reaches no other site when it opens, so it needs no cookie notice                                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-SURVEY-048            | FRM-38 · the template asks a volunteer the company address in its parts, street, city and country, on the last step                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-049            | FRM-40 · the template rewords the required-answer warning of the survey, Answer this question to go on                                                                                                                                                                                            | ✅     |
| APP-TEMPLATE-SURVEY-050            | FRM-41 · the template tags a response Heavy researcher when the team talks to users every week                                                                                                                                                                                                    | ✅     |
| APP-TEMPLATE-SURVEY-078            | FRM-08 · the template asks a participant to rank four research tasks, Recruiting, Scheduling, Synthesis and Sharing findings, on a step of its own                                                                                                                                                | ✅     |
| APP-TEMPLATE-SURVEY-079            | FRM-09 · the template asks a participant to rate three kinds of research tool as one grid, each Poor, Fair or Good, on a step of its own                                                                                                                                                          | ✅     |
| APP-TEMPLATE-SURVEY-080            | FRM-05 · the template asks a participant where most interviews happen as a choice of four pictures, Lab, Office, Remote and Field, on a step of its own                                                                                                                                           | ✅     |
| APP-TEMPLATE-SURVEY-082            | FRM-37 · the template writes the question May we contact you about your answers? once, in the survey, and its research maturity quiz places it by reference in the same words                                                                                                                     | ✅     |
| APP-TEMPLATE-SURVEY-084            | FRM-15 · the template lets a panel volunteer book a 30-minute interview at /forms/book-an-interview, offered in her own time zone only the times the research team calendar in NORTHLIGHT_TEAM_CALENDAR shows free, the bookings kept in an interviews table the team subscribes to as a calendar | ✅     |
| APP-TEMPLATE-SURVEY-085            | FRM-02 · the template opens its interview booking at /forms/book-an-interview on a welcome screen, Book a 30-minute interview with a Start button, and a statement Before you book between its questions                                                                                          | ✅     |
| APP-TEMPLATE-SURVEY-086            | FRM-07 · the template asks how likely the respondent is to recommend the tools as a Net Promoter Score scale, eleven buttons from 0 to 10 with Not at all likely and Extremely likely under its ends                                                                                              | ✅     |
| APP-TEMPLATE-SURVEY-087            | FRM-18 · the template works out an interview priority under conditions, 2 for a volunteer who talks to users every week, 1 for another volunteer, 0 otherwise, and the server refuses a forged value                                                                                              | ✅     |
| APP-TEMPLATE-SURVEY-088            | FRM-24 · the template shows the survey time to complete, Takes about 2 minutes, a progress bar, and a number before each question                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-SURVEY-089            | FRM-39 · the template shows a picture on the pain question, a wall of sticky notes between the question and its answer box, loaded lazily                                                                                                                                                         | ✅     |
| APP-TEMPLATE-SURVEY-095            | FRM-13 · a volunteer who reads the panel step, ticks the interview, draws her signature and sends the survey is thanked, and the consent is stored in its words, I agree that Northlight records my interview and deletes the recording after a year, with her drawn mark and the name she typed  | ✅     |
| APP-TEMPLATE-SURVEY-FRM-REGRESSION | The survey asks, checks and looks as the template declares it                                                                                                                                                                                                                                     | ✅     |

### Needs a capability

| Row    | Capability                                      | Gap record          |
| ------ | ----------------------------------------------- | ------------------- |
| FRM-12 | Taking a payment with the survey                | DEC-285 (by design) |
| FRM-27 | Keeping the answers of a survey left unfinished | unrecorded          |

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- E2E spec: `specs/templates/survey/questions-logic-and-the-look.spec.ts` (helpers in `specs/templates/survey/northlight.ts`)

---

## US-TEMPLATE-SURVEY-005: Follow-ups and the panel

**As a** research team that turns respondents into interviews,
**I want to** score each response, add the volunteers to the panel, tell the team, and send the volunteers interview times,
**so that** a willing respondent becomes a booked interview without anyone copying an address.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/survey/follow-ups-and-the-panel.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                  | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-SURVEY-051            | AUT-03 · every response is scored from its frequency and its satisfaction, the score in a column of the Responses grid                                                                                                                                                                                                                     | ✅     |
| APP-TEMPLATE-SURVEY-052            | AUT-05 · a respondent who agrees to an interview joins the panel as Invited, and the Panelists page lists them                                                                                                                                                                                                                             | ✅     |
| APP-TEMPLATE-SURVEY-053            | AUT-01 · the template emails the research team at research@northlight.example on each new response, naming the role                                                                                                                                                                                                                        | ✅     |
| APP-TEMPLATE-SURVEY-054            | AUT-02 · the template emails a volunteer interview times to choose from                                                                                                                                                                                                                                                                    | ✅     |
| APP-TEMPLATE-SURVEY-090            | AUT-03 · the template routes each volunteer to an interviewer by score, Iris Okafor from a score of 13, Kofi Mensah below it                                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-091            | AUT-05 · the template follows the panel by its changes and by date, a panelist a member moves to Scheduled emailed Your interview with Northlight is booked with the day in words, Wednesday 25 November at 10:00 in the operator time zone with no UTC suffix, and no video link promised, and a daily reminder automation over the panel | ✅     |
| APP-TEMPLATE-SURVEY-096            | AUT-05 · a panelist who books her interview on the booking form is moved to Scheduled at the booking start and marked Booked through the form, mailed no second confirmation, while a booking from an address not on the panel, or from a panelist the team has already scheduled, changes no panelist                                     | ✅     |
| APP-TEMPLATE-SURVEY-AUT-REGRESSION | The scores and the panel follow the responses as the template declares them                                                                                                                                                                                                                                                                | ✅     |

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- E2E spec: `specs/templates/survey/follow-ups-and-the-panel.spec.ts` (helpers in `specs/templates/survey/northlight.ts`)

---

## US-TEMPLATE-SURVEY-006: Sharing and embedding the survey

**As a** team that has to put its survey in front of people,
**I want to** place the survey on another site, open it in a popup, share it with a picture, give it a short address and our own domain, host it on a landing page and have it found by search engines,
**so that** the people we want to hear from reach the survey wherever they are.

**Status**: `[x]` Complete

**Area**: `APP` · **E2E Spec**: `specs/templates/survey/sharing-and-embedding-the-survey.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                             | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SURVEY-056            | APP-01 · the template lets the survey show on another site: the survey opts in to embedding, and the scaffold notes give the launcher snippet and SOVRIUM_FORM_EMBED_ORIGINS                                          | ✅     |
| APP-TEMPLATE-SURVEY-057            | APP-02 · the template tells, in the scaffold notes, how the launcher opens the survey over another site as a popup, a slider, a side tab or a full page, the launcher served and the survey framed for the named site | ✅     |
| APP-TEMPLATE-SURVEY-058            | APP-03 · the template gives the survey a share image and title, read in the page Open Graph tags                                                                                                                      | ✅     |
| APP-TEMPLATE-SURVEY-059            | APP-04 · the template gives the survey a short address of its own, /survey                                                                                                                                            | ✅     |
| APP-TEMPLATE-SURVEY-060            | APP-05 · the template tells, in the scaffold notes, how to serve the survey at its own address, research.northlight.example                                                                                           | ✅     |
| APP-TEMPLATE-SURVEY-061            | APP-06 · the template adds a public landing page at /study introducing the study above the survey                                                                                                                     | ✅     |
| APP-TEMPLATE-SURVEY-062            | APP-08 · the template lists the study page that places the survey in its sitemap for search engines, in English and in French                                                                                         | ✅     |
| APP-TEMPLATE-SURVEY-081            | APP-07 · the template adds a two-question check-in at /forms/interview-check-in whose emailed score links open it on the second question, the score kept                                                              | ✅     |
| APP-TEMPLATE-SURVEY-APP-REGRESSION | The survey is shared and embedded as the template wires it                                                                                                                                                            | ✅     |

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- E2E spec: `specs/templates/survey/sharing-and-embedding-the-survey.spec.ts` (helpers in `specs/templates/survey/northlight.ts`)

---

## US-TEMPLATE-SURVEY-007: Accounts, roles and sign-in

**As a** admin of the research app,
**I want to** give each person an account and a role, protect accounts with a second factor and offer single sign-on,
**so that** everyone reads what their role allows, behind a sign-in we trust.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/survey/accounts-roles-and-sign-in.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                             | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SURVEY-063            | ACC-01 · the team signs in as an admin and a member, the member reading the responses but deleting none                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-064            | ACC-02 · a member turns on two-step sign-in himself, from the Account page his sidebar links, Turn on two-step sign-in with his password, and is shown the QR code for his authenticator app                                                                                                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-SURVEY-099            | ACC-02 · a member who turns on two-step sign-in at /account and confirms it with a code is asked for a code after his password at the next sign-in, on /two-step Enter your code, and reaches the Summary only with the code from his authenticator app                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-100            | ACC-02 · the sign-in link Sovrium draws on the second step, Back to sign in on /two-step opened with no sign-in waiting, leads to the template sign-in page /sign-in and its Sign in heading, never to /login                                                                                                                                                                                                                                         | ✅     |
| APP-TEMPLATE-SURVEY-101            | ACC-02 · a member who lost his phone signs in with one of the ten recovery codes the Account page gave him, typed under Lost your phone? on /two-step and sent with Sign in with a recovery code, reaches the Summary, and the same code refused the second time with Invalid backup code                                                                                                                                                             | ✅     |
| APP-TEMPLATE-SURVEY-065            | ACC-03 · the template offers single sign-on on its sign-in page, a Sign in with SSO button, once the operator gives the identity provider certificate in NORTHLIGHT_SSO_CERT, named in its .env.example                                                                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-092            | ACC-01 · the template seeds a viewer, Lena Park, who signs in to the Summary and reads the responses and the panel but whose edit of a panelist answers 404                                                                                                                                                                                                                                                                                           | ✅     |
| APP-TEMPLATE-SURVEY-093            | ACC-01 · each role reads its own share: the viewer Lena Park the answers and where each panelist stands but never who gave or is them, the bookings and three other tables 404, the forms, quiz answers, interviews and bookings pages 404, three pages in her sidebar and no toolbar; the member Kofi Mensah all six tables, names, emails and notes included, and the quiz answers and check-ins from the Forms page; a caller with no session none | ✅     |
| APP-TEMPLATE-SURVEY-094            | ACC-01 · the insights agent is listed with its prompt to a member and never to the viewer, whose Responses page draws no Summarise the responses button                                                                                                                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-SURVEY-098            | ACC-01 · the survey keeps the study page promise: a volunteer signed out stores her name, email, company address, research plan, video and signed consent, which the admin reads and the viewer Lena Park never does, her answers read without them                                                                                                                                                                                                   | ✅     |
| APP-TEMPLATE-SURVEY-ACC-REGRESSION | The team signs in with the roles the template declares                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- E2E spec: `specs/templates/survey/accounts-roles-and-sign-in.spec.ts` (helpers in `specs/templates/survey/northlight.ts`)

---

## US-TEMPLATE-SURVEY-008: Administration

**As a** admin who runs the research app,
**I want to** see what the team changed, keep the data on our own machine and list our forms in one place,
**so that** the app is ours to run and to account for.

**Status**: `[x]` Complete

**Area**: `ADM` · **E2E Spec**: `specs/templates/survey/administration.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                            | Status |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SURVEY-066            | ADM-02 · a change made by the team is kept in the activity log, and the admin reads the people in the console        | ✅     |
| APP-TEMPLATE-SURVEY-067            | ADM-03 · the app keeps its database and its files in the data directory it is started with                           | ✅     |
| APP-TEMPLATE-SURVEY-068            | ADM-01 · the template adds a Forms page at /all-forms listing its forms, each with its link and its count of answers | ✅     |
| APP-TEMPLATE-SURVEY-ADM-REGRESSION | The app is run and kept as the template sets it up                                                                   | ✅     |

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- E2E spec: `specs/templates/survey/administration.spec.ts` (helpers in `specs/templates/survey/northlight.ts`)

---

## US-TEMPLATE-SURVEY-009: Integrations and the API

**As a** research team whose answers feed other tools,
**I want to** read the responses through an API, post each one to another service, open the survey from a page's own script, give an AI client the data and count the visits,
**so that** the responses reach the rest of our tools without a copy and paste.

**Status**: `[x]` Complete

**Area**: `INT` · **E2E Spec**: `specs/templates/survey/integrations-and-the-api.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                 | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SURVEY-069            | INT-02 · a member makes his own API key, Notebook, with Make an API key on the Account page, sees it once, and that key in x-api-key reads the six responses with their answers, while a caller with no key reads nothing | ✅     |
| APP-TEMPLATE-SURVEY-070            | INT-01 · the template posts each new response to the address in RESEARCH_WEBHOOK_URL                                                                                                                                      | ✅     |
| APP-TEMPLATE-SURVEY-071            | INT-03 · the template tells, in the scaffold notes, how a page script opens the survey with Sovrium.forms.open and hears sovrium:form-submitted, from the launcher the app serves                                         | ✅     |
| APP-TEMPLATE-SURVEY-072            | INT-04 · the template opens its data to an AI client, a tool listing the responses among the MCP tools                                                                                                                    | ✅     |
| APP-TEMPLATE-SURVEY-073            | INT-06 · the template loads Google Analytics and the Meta Pixel on its interview check-in only once a visitor accepts the marketing purpose, and the survey carries none                                                  | ✅     |
| APP-TEMPLATE-SURVEY-097            | INT-06 · the cookie notice links Read the privacy policy to /privacy, a page open to anyone that names Google Analytics and the Meta Pixel and the interview check-in they load on                                        | ✅     |
| APP-TEMPLATE-SURVEY-INT-REGRESSION | The responses reach other systems as the template wires them                                                                                                                                                              | ✅     |

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- E2E spec: `specs/templates/survey/integrations-and-the-api.spec.ts` (helpers in `specs/templates/survey/northlight.ts`)

---

## US-TEMPLATE-SURVEY-010: AI on the responses

**As a** research team with many open answers to read,
**I want to** ask an assistant what the responses say,
**so that** the summary of a hundred answers takes a sentence.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/survey/ai-on-the-responses.spec.ts`

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SURVEY-074           | AI-03 · the template adds a Summarise the responses button to the Responses page, an agent writing a summary of the responses Iris may read and answering a question about the same rows | ✅     |
| APP-TEMPLATE-SURVEY-AI-REGRESSION | The AI reads the responses as the template wires it                                                                                                                                      | ✅     |

### Needs a capability

| Row   | Capability                                                      | Gap record |
| ----- | --------------------------------------------------------------- | ---------- |
| AI-02 | Follow-up questions asked by an AI while the respondent answers | unrecorded |
| AI-04 | Recruited participants, video research and highlight reels      | unrecorded |
| AI-05 | A question that answers the respondent's own questions          | unrecorded |

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- E2E spec: `specs/templates/survey/ai-on-the-responses.spec.ts` (helpers in `specs/templates/survey/northlight.ts`)

---

## US-TEMPLATE-SURVEY-011: Templates, previews and versions

**As a** person who sets up the team's surveys,
**I want to** start from another template, look at the survey as a phone shows it and go back to an earlier version,
**so that** a new survey starts from something that works and a mistake costs an undo.

**Status**: `[ ]` Not Started

**Area**: `BLD` · **E2E Spec**: `specs/templates/survey/templates-previews-and-versions.spec.ts`

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                 | Status |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-SURVEY-075            | BLD-02 · the template tells, in the scaffold notes, where the other form templates are listed and how to start from one                   | ⏳     |
| APP-TEMPLATE-SURVEY-076            | BLD-03 · the template tells, in the scaffold notes, how to look at the survey at phone width while editing it                             | ⏳     |
| APP-TEMPLATE-SURVEY-077            | BLD-04 · the template tells, in the scaffold notes, how to go back to an earlier version of the survey from the history the watcher keeps | ⏳     |
| APP-TEMPLATE-SURVEY-BLD-REGRESSION | The scaffold says where to start, how to preview and how to go back                                                                       | ⏳     |

### Implementation References

- Template config: `src/templates/survey/app.yaml`, `src/templates/survey/config/`
- E2E spec: `specs/templates/survey/templates-previews-and-versions.spec.ts` (helpers in `specs/templates/survey/northlight.ts`)
