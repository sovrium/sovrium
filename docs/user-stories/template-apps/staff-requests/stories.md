# Staff requests template — the Meridian Desk demo

> **Feature Area**: Templates - Staff requests
> **Config**: `src/templates/staff-requests/app.yaml` (+ `config/`, `library/`, `seed/`), generated from `scripts/build/template-sources/overlays/staff-requests/`
> **E2E Specs**: `specs/templates/staff-requests/staff-requests.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template staff-requests` scaffolds an internal requests desk. Staff sign in and ask for time off or
equipment through forms whose next questions follow the answers; a manager approves or declines
from one list; each person follows their own requests; a newcomer takes a short onboarding check
scored from its right answers. This file is its behavioural contract: what a person who scaffolds
the template, with or without its demo, must be able to do, on which page, with which figures on the
screen. Nothing here restates a pixel.

The demo is **Meridian Desk**, the desk of a fictional sixty-person engineering consultancy. Ines
Moreau manages it (admin); Sara Lindqvist reviews the answers for HR (reviewer); Hugo Brandt and
Kofi Mensah are staff (members). The seed holds six time-off requests, six equipment requests and three
onboarding checks; every date in `seed/` is relative to the day the seed runs, and the server reads
the same day, so the figures below hold whatever the calendar says.

What the template proves, and what it deliberately does not:

- It proves requests taken inside a company, built from configuration: forms only signed-in staff can fill in, each in steps, whose questions follow the
  answers (planned leave asks who covers and must be answered, sick leave asks for a doctor's note,
  a laptop asks for a quote, a software licence asks which software and must be answered); a request
  that names who asked without asking; a row rule that keeps each member to their own requests on
  every page and through the API; an approvals list where a manager decides and an automation dates
  the decision; and an onboarding check scored from its answers by the table.
- It proves that a team leaving Microsoft Forms lands somewhere: the template scaffolds without its
  demo, says on each page where requests come from, and takes a responses workbook through
  `sovrium import --from microsoft-forms`. The tool has no API and no export of the form itself, so
  the import is file-based and infers the form from the workbook's columns.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That a
  multi-step form advances, a formula computes or a row rule filters is proven by the platform's
  own stories; here it is proven that this template wires them where its storyline needs them.
- The template keeps a scored onboarding check, because a short check graded from its answers is a common part of welcoming someone; it is scored by a formula column. A security
  refresher is a graded quiz: each answer right or wrong with its feedback on the person's own
  result page, a practice copy, a time limit, and a manager's note on each check (US-004).

### Two kinds of story

- **US-TEMPLATE-STAFF-REQUESTS-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-STAFF-REQUESTS-002 to 012** go beyond the storyline, one story per area (`VEW` to
  `OPS`), one criterion per row. A row is one capability of its area: one the template does (level
  `a`) has a passing criterion asserting what it does; one the engine does but the template does not
  (level `b`) has a pending criterion (`test.fixme`) saying what the template must add; one the engine
  cannot do (level `c`) has no criterion and sits in the story's "Needs a capability" table, or
  under "Areas with no criterion" when its whole area is at `c`. Each criterion starts with its row
  id. The rule is in [`../README.md`](../README.md#stories-by-area).

### The seeded accounts

| Account                           | Role     | Password                            |
| --------------------------------- | -------- | ----------------------------------- |
| `ines.moreau@meridian.example`    | admin    | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `hugo.brandt@meridian.example`    | member   | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `sara.lindqvist@meridian.example` | reviewer | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `kofi.mensah@meridian.example`    | member   | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `workbook@meridian.example`       | feed     | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sara Lindqvist is the HR reviewer: she reads every response of every form, decides none, and still
files her own requests. "Workbook feed" is the account the time-off workbook (INT-01) reads as,
with a `feed` role that reads the time-off requests and nothing else: it files nothing, and signed
in it finds only the Summary.

Sign-up is closed; the first administrator comes from `AUTH_ADMIN_*` and the demo accounts from
`seed/users.yaml`. A member fills in the forms and reads only the requests they filed; a reviewer
fills them in too and reads every request without deciding any; an admin reads every request,
approves or declines it, and alone may change or delete one. Every page and every form needs a
session.

### Figures the seed must produce

| Figure                        | Value                                                             |
| ----------------------------- | ----------------------------------------------------------------- |
| Time off waiting (admin)      | 2                                                                 |
| Equipment waiting (admin)     | 3                                                                 |
| Time off decided, 30 days     | 4 (a request decided longer ago is left out)                      |
| Equipment approved            | €1,410 (890 + 520)                                                |
| Average check score           | 3 ((4 + 3 + 2) / 3)                                               |
| Leave starting soon           | Kofi Mensah (in three days), then Sara Lindqvist (in three weeks) |
| Waiting, as Hugo reads it     | 1 time off, 1 equipment                                           |
| Hugo's own rows               | 3 time-off requests, 2 equipment requests, 1 onboarding check     |
| Time-off grid                 | 6 requests; Pending 2; Declined 1 (Hugo's, with its reason)       |
| Equipment grid                | 6 requests, €4,200 in all                                         |
| Onboarding checks, To go over | Kofi Mensah (2)                                                   |

The score is one point per right answer: Your manager, The equipment request form, Hand it back to
operations, The company drive. Three or more read Passed, fewer To go over. Seeding loads the
decisions with their dates already written; it does not run the two dating automations.

---

## US-TEMPLATE-STAFF-REQUESTS-001: Staff requests

The storyline: the Meridian Desk requests demo, end to end. (The title is the template's name so
that this story keeps mapping to `specs/templates/staff-requests/staff-requests.spec.ts`.)

**As a** small company that wants to run its internal requests on a server of its own,
**I want to** scaffold the template, seed it, have staff ask for time off and equipment through
forms that follow their answers, decide from one approvals list and see each decision dated, keep
every member to their own requests, score an onboarding check, and start the same app empty and
bring my responses workbook into it,
**so that** I can tell, without writing any configuration first, whether my request forms and their
responses survive the move.

**Status**: `[x]` Complete

### Storyline

1. **Strangers stay out** — every page sends a signed-out visitor to sign in, the records API
   answers 401, and every form sends them to sign in too: a request with nobody behind it could
   not be decided.
2. **Each role lands on the Summary** — Ines's sidebar leads to the approvals and every form's
   responses; Hugo's to his requests and the three forms, and to no page he may not open.
3. **The Summary** — what waits, what was decided in thirty days, the equipment approved, the
   average check score, a chart per answer worth counting, and the leave starting soon. The same
   page read by Hugo counts his own requests only.
4. **A member reads his own** — Hugo lists only his rows, cannot approve or delete his own request,
   and the manager's pages answer him 404.
5. **Asking for time off** — planned leave asks who covers and waits for an answer, sick leave asks
   for a doctor's note; the request names Hugo without asking and waits.
6. **Asking for equipment** — a software licence asks which software, a laptop asks for a quote;
   Hugo's laptop request appears under My requests as Pending.
7. **Deciding** — Ines approves the laptop from Approvals; it leaves the list and the day of the
   decision is written beside it.
8. **The onboarding check** — Kofi answers three of four right and reads Passed; the To go over
   view keeps the checks below three, lowest first.
9. **The responses grids** — every request, counted, with its controls and its views by decision,
   and a row that opens the whole request.
10. **My workbook lands** — the same template scaffolded without its demo says where requests come
    from, and a responses workbook imported into it answers as a form with its responses loaded.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                                    | Status |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-001        | The template validates and boots, its sign-in page names Meridian Desk, every desk page sends an anonymous visitor to sign in, the records API answers 401 for each table, and each of the three forms sends a signed-out visitor to sign in with the form as the way back                   | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-002        | The admin and a member sign in and land on the Summary; the admin's sidebar leads to Approvals and the three responses grids, the member's to My requests and the three forms and to no page a member may not open                                                                           | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-003        | The Summary reads, for the admin, 2 time off and 3 equipment waiting, 4 time off decided in 30 days (one decided 55 days ago left out), €1,410 of equipment approved and an average check score of 3, four charts and the leave starting soon in date order; for a member, their own 1 and 1 | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-004        | A member reads only their own requests, another member request by id, the survey answers and the drafted explanations answer them 404, they cannot decide or delete one (404), and the manager pages answer them 404                                                                         | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-005        | On the time-off form, planned leave shows who covers and holds the step until it is answered, sick leave shows the doctor's note instead; the request is stored with the signed-in member as requester, the cover and the dates, and is Pending                                              | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-006        | On the equipment form, a software licence shows which software and a laptop shows the quote instead; a laptop request sent by a member appears under their My requests as Pending, beside their earlier requests                                                                             | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-007        | The admin approves a member's pending laptop request from its row of Equipment to decide; the row leaves the list, the request is Approved, and today's date is written under Decided on                                                                                                     | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-008        | An onboarding check with three right answers out of four is stored with a score of 3 and reads Passed; the admin's To go over view keeps the checks below three only, a new score of 1 before the seeded score of 2                                                                          | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-009        | The Time off grid lists the six requests with a count under its columns, its controls and views by decision (Pending keeps two, Declined one), and a row opens the whole request with the reason for the decline; Equipment counts six and adds their cost                                   | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-010        | Scaffolded with --no-demo, the template carries no seed, validates and boots; Approvals and the equipment grid show their empty message with where requests come from, the Summary reads zero with its charts' empty messages, and the forms answer                                          | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-011        | A Microsoft Forms responses workbook imported into the empty scaffold with --from microsoft-forms --write --apply is reported as a form inferred from its columns, answers at /forms/responses, its three responses are loaded, and the template's forms still answer                        | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with a responses workbook imported into it                                                                                                                                                                 | ✅     |

### Limits

- **Imported quizzes.** An imported quiz keeps its points and feedback as plain columns, and the
  right answers are not in the workbook, so it is not graded again after the import.
- **Notifications and flows**: the template's automations mail the manager each time-off request,
  tell the person why a request was declined, and mail an equipment receipt (US-004, US-005).

### Implementation Notes

- The spec boots `src/templates/staff-requests/app.yaml` itself and seeds it with
  `sovrium seed src/templates/staff-requests/app.yaml` into a private data directory, on the day
  the spec runs: every seeded date is relative to that day and the server reads the same one, so
  the figures do not drift. The decision date is compared with the local day or the UTC day.
- Each form is filled in signed in as the member who asks; criteria that write (the time-off and
  equipment requests, the approval, the onboarding check) put the seed back afterwards as the admin,
  because several criteria share one booted app. In the regression, the laptop request filed by the
  form is the one the admin approves.
- The questions that follow an answer carry `visibleWhen`, and the two that must be answered also
  `requiredWhen`, on the same condition, and sit in the same step as the answer they follow, so
  they appear as the answer calls for them and block Next until answered.
- The row rule is `rowLevelPermissions.read` on `requester` or `submitted_by` equal to
  `$currentUser.id`; the Summary is one page for both roles because every read goes through it.
  My requests filters on `requester` so a manager reading it sees their own requests too.
- The approvals grids are read-only and bound to the `time_off_pending` and `equipment_pending`
  views; Approve and Decline PATCH `status`, which only an admin may write. The automations
  `date-time-off-decision` and `date-equipment-decision` watch `status` and write `decided_on`.
- The import criterion builds its workbook in the test (`buildXlsx`): the response details first
  (ID, Start time, Completion time, Email, Name), then three questions, one of them a multiple
  choice whose answers are joined and closed by `;`. The form is named after the file, so
  `Responses.xlsx` becomes the `responses` form and its `responses_responses` table. No vendor
  server is involved: the tool has no API to fetch from.
- A member's sidebar opens each form on a desk page that places it with `formRef`
  (`/ask/time-off`, `/ask/equipment`, `/ask/onboarding-check`), so a signed-in person keeps the
  sidebar; 002 reads those three links. The hosted `/forms/<name>` addresses stay, for a QR code or
  an email link, and still send a signed-out visitor to sign in (001).
- The toolbars' library blocks declare `role: toolbar`; the rendered page exposes each as a group
  ("Time-off controls", "Equipment controls", "Check controls"), which is what the spec reads.

### Implementation References

- Template config: `src/templates/staff-requests/app.yaml`, `src/templates/staff-requests/config/`
- Template sources: `scripts/build/template-sources/overlays/staff-requests/`
- Toolbars: `src/templates/staff-requests/library/block/`
- Seed: `src/templates/staff-requests/seed/`, `seed/users.yaml` for the six accounts
- Automations: `src/templates/staff-requests/config/automations/`
- Behaviour scenarios: `docs/user-stories/template-apps/staff-requests/behaviour/scenarios.json`
- E2E spec: `specs/templates/staff-requests/staff-requests.spec.ts`

---

## US-TEMPLATE-STAFF-REQUESTS-002: Reading the requests

**As a** manager who reads the answers of the company forms,
**I want to** see how many requests wait and were decided, a chart of the answers of each form, and each request on its own,
**so that** I take each decision from what was actually asked.

**Status**: `[x]` Complete

**Area**: `VEW` · **E2E Spec**: `specs/templates/staff-requests/reading-the-requests.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                         | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-012            | VEW-01 · the Summary counts the requests waiting on each form and those decided                                                                                                   | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-013            | VEW-02 · the Summary charts the answers of each form and averages the check score                                                                                                 | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-014            | VEW-03 · the manager opens one request on its own from the responses grid, every answer shown, and its link reopens it                                                            | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-015            | VEW-04 · the template shares the summary of the time-off answers with the reviewers, who read it by its link at /forms/time-off/results, naming nobody, while a member finds none | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-016            | VEW-05 · the template adds Print the responses to the time-off actions, opening a print document of every response in a new tab, one per page                                     | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-062            | VEW-02 · the results the reviewers read list the words the time-off notes share, and the newest comments of the security refresher as written                                     | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-VEW-REGRESSION | The responses are counted, charted and read one at a time                                                                                                                         | ✅     |

Notes on the criteria of this story (DEC-1582):

- **015 (VEW-04)** reads the form's `results` summary, shared with the `reviewer` role that 042 (COL-01) adds and seeded with Sara; by DEC-1582 point 3 a summary shared with a role of the app is the row whole. The time-off table is read row by row, so the audience must be a role that reads every row (the reviewer is exempt from the row rule). The summary counts only answers the form accepted, never seeded rows, and shows no figure before `minAnswers` (5), so 015 and 062 each send five requests through the form first and remove them after.
- **016 (VEW-05)** reads the `openPrint` print document of every response (layout `records`, one per page). An `openPrint` action is drawn as a link that opens a new tab, so the criterion follows the link "Print the responses (opens in a new tab)" in the page header's "Time-off actions" group, not a button of the library toolbar.
- **062 (VEW-02)** covers what 013 does not: the summary of a text question, its latest answers as written and the words used in at least two answers (Microsoft's word cloud). The engine refuses `latest` on a table read row by row, whatever the audience, so the two parts sit on two forms. The time-off summary shows the words the notes share (Lisbon, in two of the five sent) and lists no note, since a member reads only her own requests. The security refresher's summary, whose table names nobody and has no row rule, lists the newest answers of its comment question "Anything you would like explained better?" as written, beside each graded question's share answered correctly. The refresher is timed and waits for three answers, so the criterion sends three refreshers as Hugo from the form's page (its script carries the signed start the server asks for) and removes them after. Which words qualify is the platform's rule, proven by its own results specs.
- **VEW-01 needs no further criterion.** The form analytics answer the average completion time as `0`: it is not measured. What the engine does measure is the count of responses per form, which 012 already reads on the Summary (requests waiting on each form, and those decided), so no criterion reads an average time.

### Implementation References

- Template config: `src/templates/staff-requests/config/pages/home.yaml`, `src/templates/staff-requests/config/pages/time-off-responses.yaml`
- E2E spec: `specs/templates/staff-requests/reading-the-requests.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## US-TEMPLATE-STAFF-REQUESTS-003: Deleting requests

**As a** manager who clears the answers she no longer needs,
**I want to** delete requests one by one or several at once,
**so that** the lists hold only what is still useful.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/staff-requests/deleting-requests.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                  | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-017            | REC-01 · the template lets the manager tick responses in the time-off grid and delete them together from its selection bar | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-REC-REGRESSION | The manager clears the responses she no longer needs                                                                       | ✅     |

Notes on the criteria of this story:

- **017 (REC-01)** reads the selection bar the grid draws once it declares `selection: { mode: multiple }`: ticking two rows reads "2 selected", and its button named exactly "Delete" asks "Delete 2 records?" in the same bar, and Delete pressed again removes them (no dialog). The engine draws no "Delete selected" button.

### Implementation References

- Template config: `src/templates/staff-requests/config/pages/time-off-responses.yaml`
- E2E spec: `specs/templates/staff-requests/deleting-requests.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## US-TEMPLATE-STAFF-REQUESTS-004: Forms and questions

**As a** company moving its internal forms to an app of its own,
**I want to** keep every kind of question my forms ask, their steps, the questions that follow an answer, who may answer, the thank-you page and the scored check,
**so that** the staff fill in the same forms after the move.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/staff-requests/forms-and-questions.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                             | Status |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-018            | FRM-01 · each form answers at its own link, and a response sent to it is stored in its table                                                                                                                                                          | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-019            | FRM-02 · the kind of leave is a choice from four answers in a drop-down                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-020            | FRM-03 · the time-off form asks for who covers in a short answer and for a note in a long one                                                                                                                                                         | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-021            | FRM-04 · the equipment form asks how urgent the request is, from one to five                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-022            | FRM-05 · the time-off form asks for the first and the last day off with date pickers                                                                                                                                                                  | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-023            | FRM-08 · a sick leave asks for the doctor note as a file to upload                                                                                                                                                                                    | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-024            | FRM-10 · the equipment form is in two steps, Next bringing the second                                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-025            | FRM-11 · a software licence asks which software and a laptop asks for a quote, each in place of the other                                                                                                                                             | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-026            | FRM-14 · the forms are drawn in the design of the desk, at its roomier density, under their own title                                                                                                                                                 | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-027            | FRM-15 · only signed-in staff answer the forms, a stranger sent to sign in                                                                                                                                                                            | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-028            | FRM-16 · a request records who filed it without asking their name                                                                                                                                                                                     | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-029            | FRM-21 · once sent, a request shows a thank-you page saying where to follow it                                                                                                                                                                        | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-030            | FRM-27 · the onboarding check scores the answers out of four and says Passed or To go over                                                                                                                                                            | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-031            | FRM-09 · the template adds to the onboarding check how likely the person is to recommend the company, from 0 to 10                                                                                                                                    | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-032            | FRM-12 · the template shows a short video on the equipment form, between its questions                                                                                                                                                                | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-033            | FRM-17 · the template takes one answer per person to the team lunch poll at /forms/team-lunch, refusing a second as already answered, showing the person the notice in place of the question, and refusing a vote written straight into its table     | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-034            | FRM-18 · the template keeps the 2026 staff survey at /forms/staff-survey, open in October 2026 only, so a person now finds its closed page with its own message and a late answer is refused, through the form or straight into its table             | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-035            | FRM-22 · the template mails each person who sends an equipment request a receipt of the answers as a PDF                                                                                                                                              | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-036            | FRM-23 · the template emails the manager each time-off request, naming who asked                                                                                                                                                                      | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-037            | FRM-24 · the template shows a QR code of the time-off form on My requests, for a poster in the office                                                                                                                                                 | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-038            | FRM-25 · the template offers the forms in French, the language set in the form link with ?lang=fr                                                                                                                                                     | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-039            | FRM-29 · the template lets the manager write feedback on an onboarding check, shown to the person under My requests in its Onboarding check section                                                                                                   | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-053            | FRM-06 · the template asks a new joiner to rank four first-week sessions, IT setup, Meet the team, Security training and Office tour, the most useful on top                                                                                          | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-054            | FRM-07 · the template asks a new joiner to rate three statements about the first week as one grid, each answered Disagree, Neutral or Agree                                                                                                           | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-055            | FRM-20 · the template asks the four questions of the onboarding check in a new order at each visit                                                                                                                                                    | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-056            | FRM-19 · the template gives the security refresher twenty minutes, said under its title, with a timer named Time left                                                                                                                                 | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-058            | FRM-28 · the template adds a security refresher that shows each answer right or wrong with its explanation as soon as it is sent, keeps no answer in a table a respondent reads, and a practice copy whose Check answer button shows the right answer | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-059            | FRM-30 · the template offers the security refresher in Take a Test, the Windows locked-down mode, on the address its notes ask to set as BASE_URL                                                                                                     | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-063            | FRM-21 · the template numbers the questions of the onboarding check only, and the time-off thank-you page offers no second answer                                                                                                                     | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-FRM-REGRESSION | The forms ask, branch, store and thank as the template wires them                                                                                                                                                                                     | ✅     |

Notes on the criteria of this story:

- **030 (FRM-27)** removes only the check it sends (Operations, scored 4). Kofi's seeded check, To go over, stays for 039.
- **033 (FRM-17)** reads one answer per person on the team lunch poll, not on the onboarding check. The engine counts only accepted submissions, never a seeded row, so Kofi's seeded check would not count. And 030 sends the check as Kofi twice on one app (its @spec and its regression step), so a one-answer rule there would refuse the second. Kofi, whose lunch answer no other criterion of the file sends, answers once: the next one is refused `403` `already answered`, and the poll shows him the already-answered notice. Run twice on one app, his first send may already be refused; the next one always is. A vote written straight into the votes table is refused too, so the one-answer rule cannot be walked around.
- **056 (FRM-19)** reads the time limit on the security refresher. A timed form refuses any step request or submission without its page's signed start header, which would break 030 and 055 on the onboarding check. Kofi opens it, because a signed-in respondent keeps one clock per timed form, and Hugo's is the one 058 sends.
- **058 (FRM-28)** sends the timed refresher from its page, since its API refuses a submission without the signed start (`time is up`). Hugo answers the four questions, drawn as radio groups named by their labels, three right and client files "A USB key". He reads his score (3 out of 4) and the thank-you sentence, with no raw token, on the confirmation, then follows its link to his result: Right, Wrong, the feedback sentence on client files and the right answer, "The company drive". The attempts table keeps no answer (they stay on the form's submission list, which the result page reads) and names nobody, so a member who has not taken the refresher reads anonymous scores and comments, never the key, and cannot write a score of his own into it. The comment stays readable by everyone the form admits, since the engine draws no question whose column its respondent may not read. The criterion removes only the attempt it sent.
- **039 (FRM-29)** writes the feedback on Kofi's own seeded check, the one To go over, found by its requester. Kofi reads it in the "Onboarding check" section of My requests. The criterion puts the seeded feedback back after.
- **063 (FRM-21)** reads the setting beside the defaults, as DEC-1582 point 2 asks: the onboarding check, the one form declaring `display.questionNumbers: true`, numbers its questions ("1. "), while the time-off form does not, and the time-off thank-you page offers no "Submit another response". 029 reads the rest of the row, the thank-you page itself.

- **034 (FRM-18)** reads a form past its end date: Sovrium draws no « open until » line on an open form, and the closed page with its own message and the `form closed` refusal are what the row's dates and closed message do. The staff survey asks for a sign-in, like every form of the template (045).
- **038 (FRM-25)** opens `/forms/time-off?lang=fr`: the row is the interface language set in the link, and a hosted form takes it as `?lang=`. It has no `/{lang}/` address (`/fr/forms/time-off` answers 404). Only the forms are translated: the desk's own pages stay English.
- **036 (FRM-23)** asks for a day in 2031, which no other criterion asks for, and takes the manager's mail sent after its request whose body carries that year, so an earlier time-off mail from Hugo in the shared mail catcher cannot answer for it. The mail writes the dates in words, as the desk does ("2 Feb 2031").
- **035 (FRM-22)** reads the receipt as a PDF made by an automation (`document/generatePdf`) and mailed with `attachments`. A PDF offered on the thank-you page itself does not exist, which is why the row is `P`.

### Needs a capability

| Row    | Capability                           | Gap record |
| ------ | ------------------------------------ | ---------- |
| FRM-13 | Math equations written in a question | unrecorded |
| FRM-26 | A form read aloud, with reading aids | unrecorded |

### Implementation References

- Template config: `src/templates/staff-requests/config/forms/`, `src/templates/staff-requests/config/tables/`
- E2E spec: `specs/templates/staff-requests/forms-and-questions.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## US-TEMPLATE-STAFF-REQUESTS-005: Automations

**As a** company whose flows followed each new answer,
**I want to** have the app work out what a request asks and tell the person what the manager decided,
**so that** nobody has to write the follow-up by hand.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/staff-requests/automations.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                    | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-040            | AUT-01 · the template starts an automation on each new time-off request that writes the number of days asked | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-041            | AUT-02 · the template emails the person whose request is declined, with the reason the manager gave          | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-AUT-REGRESSION | The automations that follow each request                                                                     | ✅     |

Notes on the criteria of this story:

- **041 (AUT-02)** follows the desk's real decline: Approvals sets the status first and asks the manager to open the request and write the reason, so the decline alone mails nothing. Kofi is mailed once the reason is saved, with the reason and the dates in words as the desk writes them; a later edit of the reason mails nothing more. Kofi first asks for unpaid leave on days of the run's own, and the criterion counts only the decline mails that name them, since every boot of the template mails the same seeded address.

### Implementation References

- Template config: `src/templates/staff-requests/config/automations/`
- E2E spec: `specs/templates/staff-requests/automations.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## US-TEMPLATE-STAFF-REQUESTS-006: Co-authors

**As a** manager who shares the forms with a colleague,
**I want to** give a colleague the right to read every response without deciding any,
**so that** the reading of the answers is shared.

**Status**: `[x]` Complete

**Area**: `COL` · **E2E Spec**: `specs/templates/staff-requests/co-authors.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                      | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-042            | COL-01 · the template adds a reviewer role and gives it to Sara, who reads every response without deciding any | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-COL-REGRESSION | A co-author reads the responses                                                                                | ✅     |

Notes on the criteria of this story:

- **042 (COL-01)** reads what the role does, not only its name. Signed in as Sara, the records API lists all six time-off requests, her own two and everyone else's. Her approval of a waiting request is refused and the request stays Pending. Approvals answers her `404`. On the Responses page (`/responses`) she reads Hugo's request ("Family wedding abroad."). The reviewer is exempt from the time-off row rule and writes no decision.

### Implementation References

- Template config: `src/templates/staff-requests/config/auth.yaml`, `src/templates/staff-requests/seed/users.yaml`
- E2E spec: `specs/templates/staff-requests/co-authors.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## US-TEMPLATE-STAFF-REQUESTS-007: Sign-in protection

**As a** company that protects the sign-in of its staff,
**I want to** let each person add a second factor to their sign-in,
**so that** a stolen password alone does not open the desk.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/staff-requests/sign-in-protection.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                  | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-043            | ACC-01 · the template offers two-factor sign-in, which a person turns on for their account | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-ACC-REGRESSION | A second factor protects the sign-in                                                       | ✅     |

### Implementation References

- Template config: `src/templates/staff-requests/config/auth.yaml`
- E2E spec: `specs/templates/staff-requests/sign-in-protection.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## US-TEMPLATE-STAFF-REQUESTS-008: Administration

**As a** person who runs the desk for the company,
**I want to** let the staff sign in with their work account and know how to open a form to people outside,
**so that** I administer the desk without an admin centre.

**Status**: `[x]` Complete

**Area**: `ADM` · **E2E Spec**: `specs/templates/staff-requests/administration.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                    | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-044            | ADM-01 · the template offers the staff a sign-in with their Microsoft work account, its application named by MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-045            | ADM-02 · the template names SOVRIUM_FORMS_AUDIENCE=signed-in, which keeps every form of the instance to signed-in accounts, and runs with it                 | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-060            | ADM-04 · the template labels the onboarding check Internal, shown to the person on the form with how its answers are handled                                 | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-ADM-REGRESSION | Company sign-in, the forms audience switch and the classification label                                                                                      | ✅     |

Notes on the criteria of this story (DEC-1582):

- **044 (ADM-01)** boots with placeholder values of `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` and reads the address the button sends a person to. A provider declared without its credentials draws a button that does nothing, so the criterion never reads the button alone.
- **045 (ADM-02)** reads `SOVRIUM_FORMS_AUDIENCE=signed-in` in the scaffold and boots with it. DEC-1582 point 4 counts the variable under DEC-1559 A1, since its whole effect is decided by the forms the template declares. Every form the template adds must therefore ask for a sign-in, or the instance refuses to start.

### Needs a capability

| Row    | Capability                                                    | Gap record |
| ------ | ------------------------------------------------------------- | ---------- |
| ADM-03 | Forms scanned for phishing, reviewed and released by an admin | unrecorded |

### Implementation References

- Template config: `src/templates/staff-requests/config/auth.yaml`, `src/templates/staff-requests/template.yaml`
- E2E spec: `specs/templates/staff-requests/administration.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## US-TEMPLATE-STAFF-REQUESTS-009: Integrations

**As a** company whose answers ended in a shared workbook and on intranet pages,
**I want to** send each response to the workbook and embed a form in an intranet page,
**so that** the answers keep reaching where they were read.

**Status**: `[~]` Partial

**Area**: `INT` · **E2E Spec**: `specs/templates/staff-requests/integrations.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                               | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-046            | INT-01 · the template publishes the time-off responses as a workbook Excel refreshes from a keyed address, the key named MERIDIAN_WORKBOOK_KEY, a new response is in its next read, and the account it reads as reads the requests only | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-047            | INT-04 · the time-off form opts in to embedding and the scaffold names SOVRIUM_FORM_EMBED_ORIGINS, so the company intranet shows it in a frame and no other site does                                                                   | ⏳     |
| APP-TEMPLATE-STAFF-REQUESTS-057            | INT-05 · the template adds a one-question lunch poll at /forms/team-lunch whose emailed answer links open it with that day chosen and one Send my answer button                                                                         | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-INT-REGRESSION | The responses reach the tools around the desk                                                                                                                                                                                           | ✅     |

Notes on the criteria of this story:

- **046 (INT-01)** reads a view's `feed`, the capability the row is graded on: the workbook Excel keeps current from a keyed address. A push to a webhook is not that capability. The view `time_off_workbook` reads as a feed account of its own (verified address, a role that reads every time-off row), and `MERIDIAN_WORKBOOK_KEY` is at least 32 characters. That account has a `feed` role of its own: it reads the six requests, files none, reads no survey answer, gets 404 on the three `/ask/...` pages, and signed in lands on a Summary with no page to ask from.
- **047 (INT-04) is not wired in this template, and stays `test.fixme`** (DEC-1591). Framing a form on another site needs `embed.enabled`, which the engine refuses on a form that asks for a sign-in: a frame on another site carries no session. A form open to everyone is refused at start by `SOVRIUM_FORMS_AUDIENCE=signed-in`, which ADM-02 (045) boots with. The two rows cannot both hold in one template, and ADM-02 is kept: it is worth more, and every form of this staff desk asks for a sign-in. The criterion's reading stays right for a template whose forms are open: `embed.enabled` and `SOVRIUM_FORM_EMBED_ORIGINS` naming the intranet. `SOVRIUM_FRAME_ANCESTORS` frames the whole app on every instance and is no wiring of a template (DEC-1559 A1).

### Needs a capability

| Row    | Capability                                                 | Gap record |
| ------ | ---------------------------------------------------------- | ---------- |
| INT-02 | A form started from a workbook, a file drive or a notebook | unrecorded |

### Implementation References

- Template config: `src/templates/staff-requests/template.yaml`
- E2E spec: `specs/templates/staff-requests/integrations.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## US-TEMPLATE-STAFF-REQUESTS-010: AI on the requests

**As a** manager who asked the forms AI about the results,
**I want to** ask questions about the requests,
**so that** I find what waits without reading every list.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/staff-requests/ai-on-the-requests.spec.ts`

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                   | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-048           | AI-02 · the template adds Summarise the requests to the time-off responses, writing a summary of the responses on the page, and answers a question about the same responses | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-061           | AI-03 · the template keeps an explanation of each right answer of the onboarding check in a table an AI step drafts into, and publishes only the ones the manager keeps     | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-AI-REGRESSION | The manager asks the AI about the requests                                                                                                                                  | ✅     |

Notes on the criteria of this story:

- **048 (AI-02)** reads the `openAiSummary` button the row is graded on (a summary written on a view of the results, and questions about the same rows), not a chat page. The agent `desk-insights` lists `time_off_responses` among its tables. The criterion boots against the AI mock.

### Needs a capability

| Row   | Capability                                                                   | Gap record |
| ----- | ---------------------------------------------------------------------------- | ---------- |
| AI-04 | Invitations drafted and reminders sent by AI to people who have not answered | unrecorded |

### Implementation References

- Template config: `src/templates/staff-requests/app.yaml`
- E2E spec: `specs/templates/staff-requests/ai-on-the-requests.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## US-TEMPLATE-STAFF-REQUESTS-011: Copies and previews

**As a** company that duplicates its forms and checks them on a phone,
**I want to** know how to copy a form into a new one and preview the forms on a computer and a phone,
**so that** a new form starts from one that works.

**Status**: `[ ]` Not Started

**Area**: `BLD` · **E2E Spec**: `specs/templates/staff-requests/copies-and-previews.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                  | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-049            | BLD-02 · the template tells, in the scaffold notes, how to duplicate a form into a new one                                 | ⏳     |
| APP-TEMPLATE-STAFF-REQUESTS-050            | BLD-03 · the template tells, in the scaffold notes, how to preview the forms on a computer and on a phone with sovrium dev | ⏳     |
| APP-TEMPLATE-STAFF-REQUESTS-BLD-REGRESSION | The scaffold says how to copy and preview a form                                                                           | ⏳     |

### Implementation References

- Template config: `src/templates/staff-requests/template.yaml`
- E2E spec: `specs/templates/staff-requests/copies-and-previews.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## US-TEMPLATE-STAFF-REQUESTS-012: Exports and collections

**As a** company that downloads the answers and keeps its forms in collections,
**I want to** download a copy of the responses and find the forms gathered by collection,
**so that** the answers leave the desk and the forms stay in order.

**Status**: `[x]` Complete

**Area**: `OPS` · **E2E Spec**: `specs/templates/staff-requests/exports-and-collections.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                           | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-STAFF-REQUESTS-051            | OPS-01 · Export CSV above the time-off requests downloads a copy, a header and one line per request | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-052            | OPS-02 · the template adds a Forms page gathering its forms in collections                          | ✅     |
| APP-TEMPLATE-STAFF-REQUESTS-OPS-REGRESSION | The responses leave the desk as a file                                                              | ✅     |

### Implementation References

- Template config: `src/templates/staff-requests/library/block/time-off-responses-toolbar.yaml`
- E2E spec: `specs/templates/staff-requests/exports-and-collections.spec.ts` (helpers in `specs/templates/staff-requests/meridian.ts`)

---

## Areas with no criterion

The phone apps (area `MOB`) are in scope but neither the engine nor the template offers them, so the
area has no story and its row is listed here.

### Needs a capability

| Row    | Capability                            | Gap record |
| ------ | ------------------------------------- | ---------- |
| MOB-01 | The forms in a phone app of their own | DEC-1318   |
