# Expenses template — the Harbourline Studio demo

> **Feature Area**: Templates - Expenses
> **Config**: `src/templates/expenses/app.yaml` (+ `config/`, `library/`, `seed/`)
> **E2E Specs**: `specs/templates/expenses/expenses.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template expenses` scaffolds a team's expense list and its budgets, on
its own server: one sheet typed into like a spreadsheet, with typed columns, formula and dropdown
columns, totals under the columns and saved views along its top; a second sheet the first one
draws its choices from; and a summary page that adds both up. This file is its behavioural
contract: what a person who scaffolds the template, with or without its demo, must be able to do,
on which page, with which figures on the screen. Nothing here restates a pixel.

The demo is **Harbourline Studio**, a fictional design studio that keeps its expenses against a
monthly budget per category. Nadia Okafor (admin) approves them; Tom Berger and Ines Marchal
(members) log what they paid for. Every date in `seed/` is relative to the day the seed runs, so
`sovrium seed --today <day>` pins them; amounts are in euros.

What the template proves, and what it deliberately does not:

- It proves a sheet built from configuration: a grid you type into, a
  column worked out from the others, a column that only takes the values of a list, a column whose
  choices are the rows of another sheet, totals under the columns, and filter and group-by views
  everyone shares.
- It proves the one thing a shared spreadsheet cannot do: a member reads and edits only the rows
  they paid for, and only the admin approves or deletes one, on the server, for the page and the
  API alike.
- It proves that a team leaving Google Sheets lands somewhere: the template scaffolds without its
  demo, says on each sheet what to do first, and takes a spreadsheet through `sovrium import
--pages`.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That
  a grid sums a column, that a formula field computes or that a row-level rule filters a list is
  proven by the platform's own stories; here it is proven that this template wires them where its
  storyline needs them.
- Beside the typed sheets, its workbooks are free-form spreadsheets of several sheets, typed into
  cell by cell with a Name box, a Formula bar and a Data menu. A chart drawn over a range is not
  reproduced, and a chart sheet and a formula column of an imported spreadsheet are
  reported by the import, not rebuilt.

### Two kinds of story

- **US-TEMPLATE-EXPENSES-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-EXPENSES-002 to 014** go beyond the storyline, one story per area (`DAT` to
  `OPS`), one criterion per row. A row is one capability of its area: one the template does (level
  `a`) has a passing criterion asserting what it does; one the engine does but the template does not
  (level `b`) has a pending criterion (`test.fixme`) saying what the template must add; one the engine
  cannot do (level `c`) has no criterion and sits in the story's "Needs a capability" table, or
  under "Areas with no criterion" when its whole area is at `c`. Each criterion starts with its row
  id. The rule is in [`../README.md`](../README.md#stories-by-area).

### The seeded accounts

| Account                            | Role   | Password                            |
| ---------------------------------- | ------ | ----------------------------------- |
| `nadia.okafor@harbourline.example` | admin  | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `tom.berger@harbourline.example`   | member | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `ines.marchal@harbourline.example` | member | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed; the first administrator comes from `AUTH_ADMIN_*` and the demo accounts from
`seed/users.yaml`. A member adds and edits their own expenses; only an admin changes a Status,
reassigns who paid, deletes an expense or changes a budget line.

### Figures the seed must produce

| Figure                                      | Value                                                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Records                                     | 11: 6 expenses, 5 budget lines                                                                                |
| Spent (Rejected left out)                   | €807.80 (all six rows: €865.80)                                                                               |
| Waiting for approval                        | 2 (Tom 1, Ines 1)                                                                                             |
| To repay (Approved)                         | €233.50 across 2 rows                                                                                         |
| Reclaimable VAT                             | €58.13                                                                                                        |
| Travel                                      | budget €600, spent €634.90, remaining -€35, Over budget                                                       |
| Meals, Office, Software, Equipment          | Within budget                                                                                                 |
| What Tom reads                              | 3 rows; Spent €257.40, 1 waiting, €233.50 to repay, €36.49 VAT                                                |
| Spent per person (Rejected left out)        | Nadia €238.00 (1), Tom €257.40 (3), Ines €312.40 (1)                                                          |
| Expense amounts                             | 6; median €116.75; by steps of €100: 3, 1, 1, 1                                                               |
| Amounts the admin sees in All expenses      | the smallest shaded green, the largest red (a colour scale on `amount`)                                       |
| Workbooks                                   | 2 rows, 2027 forecast and Supplier list, owned by Nadia, each document one empty sheet: a seed writes no cell |
| The 2027 forecast (built by each criterion) | Forecast: monthly 600, 300, 250, 400, 800, year 28,200; Assumptions: VAT rate 0.2, months 12                  |

The forecast and the supplier list are not seeded cells: the template cannot ship a sheet's cells, so
each criterion that reads them writes them first through the sheet operations endpoint, on a copy it
deletes.

---

## US-TEMPLATE-EXPENSES-001: Expenses

The storyline: the Harbourline Studio expense sheet, end to end. (The title is the template's name
so that this story keeps mapping to `specs/templates/expenses/expenses.spec.ts`.)

**As a** small team that keeps its expenses, or any shared list, in a spreadsheet,
**I want to** scaffold the template, seed it, sign in and find the sheet as a typed grid with
totals and saved views, formula and dropdown columns, a budget sheet that tells me when a category
is over, a summary of the figures, and rows that each person only sees when they are theirs, then
start the same app empty and bring my own spreadsheet into it,
**so that** I can tell, without writing any configuration first, whether my rows and my way of
working survive the move.

**Status**: `[x]` Complete

### Storyline

1. **Summary** — what was spent, what waits for approval, what is owed back and the VAT to
   reclaim; the spend by category; each budget line with its state; the newest expenses.
2. **The sheet and its views** — every expense, numbered, with the totals under the columns; the
   To approve view keeps the submitted rows, grouped by who paid; To repay adds up what is owed.
3. **A cell or a row** — a click on a cell moves the cell cursor as in a spreadsheet; a click on a
   row's number opens the whole row in a drawer.
4. **Columns that work themselves out** — the VAT inside each amount, and what is still to repay
   once an expense is approved; Status only takes its four values.
5. **The budget sheet** — Travel has spent €634.90 of €600 and says so in red; a raised budget
   brings it back within budget.
6. **Roles and rows** — Tom, a member, sees his three rows and his own figures, gets 404 for a row
   Ines paid for and for approving his own, and adds a row that lands as his, Submitted; Nadia
   approves it and deletes it.
7. **My data lands** — the same template scaffolded without its demo says what to do first, and a
   spreadsheet imported with `--pages` shows up as pages of its own.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                                  | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-001        | The template validates and boots, its sign-in page names the app Harbourline Studio, the summary and both sheets send an anonymous visitor to sign in, and the records API lists nothing to them                                                                                                           | ✅     |
| APP-TEMPLATE-EXPENSES-002        | The admin and a member sign in and land on the Summary, whose sidebar holds Summary, Expenses and Budgets, with the count of the rows they may read that wait for approval beside Expenses (5 for the admin, 2 for Tom)                                                                                    | ✅     |
| APP-TEMPLATE-EXPENSES-003        | The Summary shows four figures read from the sheets (€807.80 spent, 2 waiting, €233.50 to repay, €58.13 VAT), the spend by category as a chart, every budget line with Travel over budget, and the six newest expenses                                                                                     | ✅     |
| APP-TEMPLATE-EXPENSES-004        | The expense sheet lists the six rows numbered, with the row count, the total and the To repay total under the columns, a toolbar to search, filter by status, export, import and add, and saved views as tabs: To approve keeps the two submitted rows grouped by who paid, To repay the two approved rows | ✅     |
| APP-TEMPLATE-EXPENSES-005        | A click on an editable cell moves the cell cursor onto it and opens nothing, while a click on a row's number opens the whole row in the drawer                                                                                                                                                             | ✅     |
| APP-TEMPLATE-EXPENSES-006        | The VAT column is worked out from the amount and its rate, an approved expense puts its amount in the To repay column, and a status outside the four of the dropdown is refused                                                                                                                            | ✅     |
| APP-TEMPLATE-EXPENSES-007        | The budget sheet lists the five lines with what each spent and has left; Travel, €634.90 spent of €600, reads Over budget in the error tone while the others read Within budget, and raising its budget brings it back                                                                                     | ✅     |
| APP-TEMPLATE-EXPENSES-008        | A member reads only the three rows they paid for, on the sheet, on the summary and through the API; a row someone else paid for answers 404, approving their own row answers 404, and a row they add is theirs and Submitted; the admin approves and deletes it                                            | ✅     |
| APP-TEMPLATE-EXPENSES-009        | Scaffolded with --no-demo, the template carries no seed, validates and boots, each sheet shows its empty message with the next step to take, and the summary reads zero with an invitation where the chart would be                                                                                        | ✅     |
| APP-TEMPLATE-EXPENSES-010        | A spreadsheet fetched with sovrium import fetch and imported into the empty scaffold with --write --apply --pages shows a page per imported sheet listing its rows, a row opening in the drawer, beside the template's own sheets                                                                          | ✅     |
| APP-TEMPLATE-EXPENSES-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with a spreadsheet imported into it                                                                                                                                                                                      | ✅     |

### Implementation Notes

- The spec boots `src/templates/expenses/app.yaml` itself and seeds it with
  `sovrium seed src/templates/expenses/app.yaml --today 2026-11-09` into a private data
  directory. No criterion depends on the server's clock: every figure is filtered on status, never
  on a date.
- Criteria that write (the approval, the raised budget, the member's new row) put the seed back
  afterwards, because several criteria share one booted app.
- The row-level rule and the field rules are read through the API as well as on the page: a member
  who asks for a row they did not pay for, or who tries to approve their own, is answered 404, the
  same answer as for a row that does not exist.
- The import criterion uses the pinned capture of the Google Sheets sandbox spreadsheet (Contacts
  and Deals, plus a chart sheet and a formula column the import reports), served by the fake vendor
  server; no spec calls Google.
- The toolbar's library block declares `role: toolbar`; the rendered page exposes it as a group
  named "Expense controls", which is what the spec reads.
- Behaviour scenarios for the capture harness live in `behaviour/scenarios.json`: each page seeded
  and empty, each saved view, the cell cursor, the drawer, the new-row sheet, the import dialog,
  the member's pages and the sign-in and sign-out states.

### Implementation References

- Template config: `src/templates/expenses/app.yaml`, `src/templates/expenses/config/`
- Toolbars: `src/templates/expenses/library/block/`
- Seed: `src/templates/expenses/seed/`, `seed/users.yaml` for the three accounts
- Import capture: `scripts/baselines/import-sources/google-sheets/`
- E2E spec: `specs/templates/expenses/expenses.spec.ts`

---

## US-TEMPLATE-EXPENSES-002: Tables and fields

**As a** studio moving its expenses out of a shared spreadsheet,
**I want to** keep each sheet as a table of typed fields (dates, amounts, rates, selects, checkboxes, people and links to the other sheet), with its formulas and its validation rules,
**so that** the numbers I relied on still add up after the move.

**Status**: `[x]` Complete

**Area**: `DAT` · **E2E Spec**: `specs/templates/expenses/tables-and-fields.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                      | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-EXPENSES-011            | DAT-01 · two sheets, the expenses and the budget lines, each row a record of its own                                           | ✅     |
| APP-TEMPLATE-EXPENSES-012            | DAT-02 · each sheet is a table with a header naming its fields and a totals line under them                                    | ✅     |
| APP-TEMPLATE-EXPENSES-013            | DAT-03 · a budget line sums the expenses that name it and works out what it has left                                           | ✅     |
| APP-TEMPLATE-EXPENSES-014            | DAT-04 · an expense keeps a date, an amount, a VAT rate, a budget line, a status and a rebill box                              | ✅     |
| APP-TEMPLATE-EXPENSES-015            | DAT-05 · an expense names the member who paid it and its budget line, both shown in the sheet                                  | ✅     |
| APP-TEMPLATE-EXPENSES-016            | DAT-06 · the Status of an expense is picked from four options                                                                  | ✅     |
| APP-TEMPLATE-EXPENSES-017            | DAT-07 · the Rebill field is a checkbox, ticked on the three expenses billed to a client                                       | ✅     |
| APP-TEMPLATE-EXPENSES-018            | DAT-08 · the sheet prints an amount in euros, a VAT rate in percent and a date as a date                                       | ✅     |
| APP-TEMPLATE-EXPENSES-019            | DAT-09 · a VAT rate above 100 and a status outside the four are refused                                                        | ✅     |
| APP-TEMPLATE-EXPENSES-020            | DAT-11 · a budget line lists back the expenses of the other sheet that name it                                                 | ✅     |
| APP-TEMPLATE-EXPENSES-021            | DAT-13 · the VAT and the amount to repay are worked out with ROUND and CASE formulas                                           | ✅     |
| APP-TEMPLATE-EXPENSES-022            | DAT-14 · the Summary totals the spend of each person and of each of her budget lines, Rejected left out                        | ✅     |
| APP-TEMPLATE-EXPENSES-082            | DAT-10 · the 2027 forecast names its VAT rate and defines WITH_VAT over it, and the year with VAT follows a new rate           | ✅     |
| APP-TEMPLATE-EXPENSES-084            | DAT-01 · the template lists its workbooks, and the 2027 forecast is a spreadsheet of two sheets whose formulas read each other | ✅     |
| APP-TEMPLATE-EXPENSES-DAT-REGRESSION | The sheets and their fields hold what the template declares                                                                    | ✅     |

### Needs a capability

| Row    | Capability                                   | Gap record |
| ------ | -------------------------------------------- | ---------- |
| DAT-12 | Formulas that return a whole array of values | DEC-1536   |

### Implementation References

- Template config: `src/templates/expenses/app.yaml`, `src/templates/expenses/config/tables/`
- E2E spec: `specs/templates/expenses/tables-and-fields.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-003: Views and finding records

**As a** studio that sorts, filters and charts its expenses every week,
**I want to** keep the saved views, the groups, the filters, the totals, the colours and the charts my sheet gives me,
**so that** I read the month the way I did in the spreadsheet.

**Status**: `[~]` Partial

**Area**: `VEW` · **E2E Spec**: `specs/templates/expenses/views-and-finding-records.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                   | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-023            | VEW-01 · the expense sheet opens newest first, and To repay sorts the oldest first                                          | ✅     |
| APP-TEMPLATE-EXPENSES-024            | VEW-02 · the saved views are tabs every member shares, each filtering the rows they may read                                | ✅     |
| APP-TEMPLATE-EXPENSES-025            | VEW-03 · By category groups the expenses under each budget line, with its count                                             | ✅     |
| APP-TEMPLATE-EXPENSES-026            | VEW-04 · the Status filter above the expenses keeps the rows of the status picked                                           | ✅     |
| APP-TEMPLATE-EXPENSES-027            | VEW-05 · the expense sheet keeps its date column in place when it scrolls sideways                                          | ✅     |
| APP-TEMPLATE-EXPENSES-028            | VEW-06 · a budget line over its budget reads in the error tone, the others in the ordinary ink                              | ✅     |
| APP-TEMPLATE-EXPENSES-029            | VEW-07 · the app follows the reader, in a light theme or a dark one                                                         | ✅     |
| APP-TEMPLATE-EXPENSES-030            | VEW-08 · the expense sheet closes on a line counting the rows and summing the amount and what is to repay                   | ✅     |
| APP-TEMPLATE-EXPENSES-031            | VEW-09 · searching the expenses keeps the rows that match, and none when nothing does                                       | ✅     |
| APP-TEMPLATE-EXPENSES-032            | VEW-11 · the Summary charts the spend with a bar for each budget line                                                       | ✅     |
| APP-TEMPLATE-EXPENSES-033            | VEW-13 · the Summary is a report over the sheets: four figures, a chart, the budget lines and the newest expenses           | ✅     |
| APP-TEMPLATE-EXPENSES-034            | VEW-10 · the expense sheet has a Timeline tab placing each expense on its date, a lane per person who paid                  | ✅     |
| APP-TEMPLATE-EXPENSES-035            | VEW-12 · a supplier written in Arabic reads right to left in its cell of the Supplier list and in the Formula bar           | ✅     |
| APP-TEMPLATE-EXPENSES-085            | VEW-05 · the 2027 forecast merges its title across four columns and freezes its first two rows, both kept with the workbook | ✅     |
| APP-TEMPLATE-EXPENSES-086            | VEW-06 · the expense sheet shades each amount on a scale, the smallest green and the largest red                            | ✅     |
| APP-TEMPLATE-EXPENSES-087            | VEW-07 · a cell of the expense sheet keeps the fill and the text colour the admin gives it by hand                          | ⏳     |
| APP-TEMPLATE-EXPENSES-088            | VEW-08 · the Summary shows how the six expense amounts are spread: their count, their median and a histogram                | ✅     |
| APP-TEMPLATE-EXPENSES-089            | VEW-09 · find and replace renames the Equipment line of the 2027 forecast to Hardware                                       | ✅     |
| APP-TEMPLATE-EXPENSES-090            | VEW-13 · the Summary report narrows every figure to one budget line and prints as a PDF                                     | ✅     |
| APP-TEMPLATE-EXPENSES-VEW-REGRESSION | The views and the ways of finding records the template ships                                                                | ✅     |

### Implementation References

- Template config: `src/templates/expenses/config/pages/`, `src/templates/expenses/config/tables/`, `src/templates/expenses/library/block/`
- E2E spec: `specs/templates/expenses/views-and-finding-records.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-004: Records and editing

**As a** member who types expenses in a grid,
**I want to** edit cells in place, add and delete rows, paste from a spreadsheet, drag a value down and keep a receipt with each row,
**so that** entering the month is as quick as it was in a spreadsheet.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/expenses/records-and-editing.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                  | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-EXPENSES-036            | REC-01 · a cell of the expense sheet is edited in place, the value typed written on Enter                                                  | ✅     |
| APP-TEMPLATE-EXPENSES-037            | REC-02 · New expense adds a row from the drawer, and the admin deletes it                                                                  | ✅     |
| APP-TEMPLATE-EXPENSES-038            | REC-03 · rows copied from a spreadsheet and pasted on the budget sheet are previewed, then added                                           | ✅     |
| APP-TEMPLATE-EXPENSES-039            | REC-04 · dragging the fill handle of a VAT rate onto the next row copies it there                                                          | ✅     |
| APP-TEMPLATE-EXPENSES-040            | REC-07 · the template keeps the photo of a receipt as a file attached to its expense, shown in its cell and its drawer                     | ✅     |
| APP-TEMPLATE-EXPENSES-041            | REC-08 · the forecast workbook answers the spreadsheet shortcuts F2, Ctrl+F and Ctrl+H                                                     | ✅     |
| APP-TEMPLATE-EXPENSES-042            | REC-10 · the template runs in the time zone its scaffold sets, Europe/Paris, so an expense shows the Paris time it was added               | ✅     |
| APP-TEMPLATE-EXPENSES-080            | REC-05 · the Supplier list workbook's Data menu removes a repeated supplier and splits each supplier's city into the next column           | ✅     |
| APP-TEMPLATE-EXPENSES-081            | REC-09 · the Supplier list's Formula bar is spell-checked for text and never for a formula, and the Data menu switches the suggestions off | ✅     |
| APP-TEMPLATE-EXPENSES-083            | REC-06 · goal seek on the 2027 forecast finds the monthly Travel budget that keeps the year at 30,000                                      | ✅     |
| APP-TEMPLATE-EXPENSES-091            | REC-01 · a cell of the 2027 forecast is edited in place or in the Formula bar, and the year follows                                        | ✅     |
| APP-TEMPLATE-EXPENSES-REC-REGRESSION | Rows are edited, added, pasted and filled as on a spreadsheet                                                                              | ✅     |

### Needs a capability

| Row    | Capability                         | Gap record |
| ------ | ---------------------------------- | ---------- |
| REC-11 | Working without a connection       | DEC-1318   |
| REC-12 | Recording a video inside the sheet | unrecorded |

### Implementation References

- Template config: `src/templates/expenses/config/pages/expenses.yaml`, `src/templates/expenses/config/pages/budgets.yaml`
- E2E spec: `specs/templates/expenses/records-and-editing.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-005: Forms and intake

**As a** studio whose people sent expenses through a form linked to the sheet,
**I want to** keep a form whose answers land as rows of the expense sheet,
**so that** nobody has to open the sheet to hand in a receipt.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/expenses/forms-and-intake.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                     | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-043            | FRM-01 · Submit an expense, reached from the expense sheet, lands each answer as a Submitted row of the sheet | ✅     |
| APP-TEMPLATE-EXPENSES-FRM-REGRESSION | A form feeds the expense sheet                                                                                | ✅     |

### Implementation References

- Template config: `src/templates/expenses/app.yaml`
- E2E spec: `specs/templates/expenses/forms-and-intake.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-006: Automations

**As a** studio that used notification rules and scripts on its sheet,
**I want to** be told when an expense is handed in, have each row numbered by a script and large expenses held for approval,
**so that** the approval round needs nobody to watch the sheet.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/expenses/automations.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                   | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-044            | AUT-01 · the template emails the admin each expense submitted, to approve                                                                                                                                   | ✅     |
| APP-TEMPLATE-EXPENSES-045            | AUT-03 · the template gives each new expense a reference, EXP and its number on four digits, written by a code step                                                                                         | ✅     |
| APP-TEMPLATE-EXPENSES-046            | AUT-04 · Close the month raises one review on the expense and budget sheets that freezes both until the admin approves it in Month-end review, a section above the expense sheet that a member does not see | ✅     |
| APP-TEMPLATE-EXPENSES-AUT-REGRESSION | The automations that follow the expenses                                                                                                                                                                    | ✅     |

### Implementation References

- Template config: `src/templates/expenses/config/automations/nightly-reset.yaml`
- E2E spec: `specs/templates/expenses/automations.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-007: Pages and publishing

**As a** studio that published a chart, printed the sheet and emailed it to the accountant,
**I want to** find the sheets as pages of one app, a published chart, a printable sheet and a sheet sent as a file,
**so that** what left the spreadsheet still leaves the app.

**Status**: `[x]` Complete

**Area**: `APP` · **E2E Spec**: `specs/templates/expenses/pages-and-publishing.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                 | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-047            | APP-04 · the sheets are pages of an app, reached from a sidebar that starts at the Summary                                                                                | ✅     |
| APP-TEMPLATE-EXPENSES-048            | APP-01 · the template publishes the budget by category at /shared/budgets, read by anyone with its link and named in no sidebar                                           | ✅     |
| APP-TEMPLATE-EXPENSES-049            | APP-02 · Print, in the Sheet actions above the expense sheet, opens its print document with every row under its header, for the admin alone; a member is offered no Print | ✅     |
| APP-TEMPLATE-EXPENSES-050            | APP-03 · Email to accountant sends the expense sheet as a CSV file with a message, a button only the admin has                                                            | ✅     |
| APP-TEMPLATE-EXPENSES-APP-REGRESSION | The sheets are pages of one app                                                                                                                                           | ✅     |

### Implementation References

- Template config: `src/templates/expenses/config/pages/`
- E2E spec: `specs/templates/expenses/pages-and-publishing.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-008: Collaboration

**As a** team that works in the same sheet at once,
**I want to** see what changed and who changed it, see changes as they happen, discuss a row or start a call from it, and be told when my expense moves,
**so that** the month is closed by a team and not by whoever last saved.

**Status**: `[x]` Complete

**Area**: `COL` · **E2E Spec**: `specs/templates/expenses/collaboration.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                  | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-051            | COL-05 · an expense keeps the history of its changes, shown in the Activity tab of its drawer                                                              | ✅     |
| APP-TEMPLATE-EXPENSES-052            | COL-01 · the expense sheet shows who else has it open and follows their changes without a reload                                                           | ✅     |
| APP-TEMPLATE-EXPENSES-053            | COL-02 · the template turns on comments on expenses, so the admin asks a member about a row                                                                | ✅     |
| APP-TEMPLATE-EXPENSES-054            | COL-04 · a member chooses how she is told of her expenses changing status, and the bell in her sidebar tells her                                           | ✅     |
| APP-TEMPLATE-EXPENSES-055            | COL-06 · the template counts who opens its pages, for the admin to read                                                                                    | ✅     |
| APP-TEMPLATE-EXPENSES-079            | COL-07 · the template adds a Join the call button to each expense, which sends Nadia and Tom to the same room for that expense on the office video service | ✅     |
| APP-TEMPLATE-EXPENSES-092            | COL-05 · an expense has a history page listing its versions, where Mark as checked names one Checked and Restore brings one back                           | ✅     |
| APP-TEMPLATE-EXPENSES-COL-REGRESSION | The history the template keeps of each row                                                                                                                 | ✅     |

### Needs a capability

| Row    | Capability                | Gap record |
| ------ | ------------------------- | ---------- |
| COL-03 | A note pinned to one cell | DEC-1537   |

### Implementation References

- Template config: `src/templates/expenses/config/pages/_expenses-record.yaml`
- E2E spec: `specs/templates/expenses/collaboration.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-009: Access, roles and sharing

**As a** studio that shared the sheet with editors and protected some ranges,
**I want to** let each member edit only the rows they paid for, keep the approval fields to the admin and ask for a second step at sign-in,
**so that** nobody approves their own expenses.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/expenses/access-roles-and-sharing.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                              | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-056            | ACC-01 · a member edits the rows they paid for but deletes none and leaves the budgets alone, the admin keeps the rest                 | ✅     |
| APP-TEMPLATE-EXPENSES-057            | ACC-02 · the Status and Paid by fields are protected, a member writing them answered 404                                               | ✅     |
| APP-TEMPLATE-EXPENSES-058            | ACC-04 · a member turns on two-step verification herself, from the Account page of the sidebar                                         | ✅     |
| APP-TEMPLATE-EXPENSES-077            | ACC-03 · the template keeps the bulk export of the expenses to the admin: Tom's CSV export answers 404 while Nadia downloads the sheet | ✅     |
| APP-TEMPLATE-EXPENSES-ACC-REGRESSION | The roles and the protected fields the template declares                                                                               | ✅     |

### Implementation References

- Template config: `src/templates/expenses/config/auth.yaml`, `src/templates/expenses/config/tables/expenses.yaml`
- E2E spec: `specs/templates/expenses/access-roles-and-sharing.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-010: Administration

**As a** person who runs the app for the studio,
**I want to** see the people and their roles, follow who changed what, know where the data lives and keep it as long as the accountant needs,
**so that** I administer the app without a Workspace admin console.

**Status**: `[~]` Partial

**Area**: `ADM` · **E2E Spec**: `specs/templates/expenses/administration.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                    | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-EXPENSES-059            | ADM-01 · the admin finds the three people and their roles in the console, which a member cannot open                                                                                                                                                         | ✅     |
| APP-TEMPLATE-EXPENSES-060            | ADM-03 · the activity log tells the admin who changed which expense                                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-EXPENSES-061            | ADM-06 · the records live in the database and directory the host chose, and the scaffold says how to choose them                                                                                                                                             | ✅     |
| APP-TEMPLATE-EXPENSES-062            | ADM-02 · the template declares the company identity provider, so once the operator sets its client the sign-in page offers the company account                                                                                                               | ✅     |
| APP-TEMPLATE-EXPENSES-063            | ADM-04 · the template keeps each expense ten years from its date, the time the accountant needs, then removes it                                                                                                                                             | ✅     |
| APP-TEMPLATE-EXPENSES-064            | ADM-07 · the template tells, in the scaffold notes, how to keep SOVRIUM_ENCRYPTION_KEY outside the server                                                                                                                                                    | ⏳     |
| APP-TEMPLATE-EXPENSES-078            | ADM-05 · the template refuses a card number typed in an expense's notes, naming the Notes field and never the number, and stores nothing                                                                                                                     | ✅     |
| APP-TEMPLATE-EXPENSES-076            | ADM-08 · with OFFICE_NETWORKS set in the environment, the template keeps admin sessions to those networks and this machine, and from any other address an admin request is answered as one with no session; with OFFICE_NETWORKS unset nothing is restricted | ⏳     |
| APP-TEMPLATE-EXPENSES-ADM-REGRESSION | The console, the activity log and the place the data lives                                                                                                                                                                                                   | ✅     |

### Needs a capability

| Row    | Capability                                                               | Gap record |
| ------ | ------------------------------------------------------------------------ | ---------- |
| ADM-09 | Group policies, advanced protection, directory and mail signing services | unrecorded |

### Implementation References

- Template config: `src/templates/expenses/config/auth.yaml`, `src/templates/expenses/template.yaml`
- E2E spec: `specs/templates/expenses/administration.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-011: Integrations and the API

**As a** studio whose sheet fed other tools through its API and add-ons,
**I want to** read and write the rows through an API and add blocks of my own to the app,
**so that** the tools around the expenses keep working after the move.

**Status**: `[x]` Complete

**Area**: `INT` · **E2E Spec**: `specs/templates/expenses/integrations-and-the-api.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                         | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-065            | INT-01 · a signed-in person reads and writes the rows of each sheet through the web API, which gives nothing to a stranger                        | ✅     |
| APP-TEMPLATE-EXPENSES-066            | INT-04 · the template installs the library two-step verification page as its third block, at /two-step where the sign-in sends a two-step account | ✅     |
| APP-TEMPLATE-EXPENSES-INT-REGRESSION | The rows reach other tools through the API                                                                                                        | ✅     |

### Implementation References

- Template config: `src/templates/expenses/config/tables/`, `src/templates/expenses/library/block/`
- E2E spec: `specs/templates/expenses/integrations-and-the-api.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-012: AI on the records

**As a** studio that asked its spreadsheet AI about the numbers,
**I want to** ask questions about the spending, turn a receipt into a row and have the AI suggest and write on each row,
**so that** the AI help stays and runs where I decide.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/expenses/ai-on-the-records.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                     | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-067           | AI-03 · the template adds an Assistant page where the studio asks questions about its spending                                                                                                                                                                | ✅     |
| APP-TEMPLATE-EXPENSES-068           | AI-04 · Read the invoice, on an expense's row of the sheet, turns the supplier PDF attached to it into its supplier, amount and date, the AI reading them from the invoice's text; a photo attached instead is refused with the reason, and nothing is filled | ✅     |
| APP-TEMPLATE-EXPENSES-069           | AI-05 · on a new expense the AI proposes its budget line and the cell stays empty; once Tom accepts the proposal the expense keeps that budget line, and a proposal Nadia dismisses on another expense leaves its cell empty                                  | ✅     |
| APP-TEMPLATE-EXPENSES-070           | AI-06 · the template adds a Justification field to expenses that the AI writes from the merchant and the notes                                                                                                                                                | ✅     |
| APP-TEMPLATE-EXPENSES-AI-REGRESSION | AI answers, reads and fills on the expense sheet                                                                                                                                                                                                              | ✅     |

### Implementation References

- Template config: `src/templates/expenses/app.yaml`, `src/templates/expenses/config/tables/expenses.yaml`
- E2E spec: `specs/templates/expenses/ai-on-the-records.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-013: Copies and starting points

**As a** studio that starts new sheets from templates,
**I want to** know how to start another app from this one and where the other starting points are,
**so that** the next app does not begin from an empty file.

**Status**: `[ ]` Not Started

**Area**: `BLD` · **E2E Spec**: `specs/templates/expenses/copies-and-starting-points.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                 | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-071            | BLD-04 · the template tells, in the scaffold notes, how to start another app from this one and where the other starting points are listed | ⏳     |
| APP-TEMPLATE-EXPENSES-BLD-REGRESSION | The scaffold says how to start another app from this one                                                                                  | ⏳     |

### Implementation References

- Template config: `src/templates/expenses/template.yaml`
- E2E spec: `specs/templates/expenses/copies-and-starting-points.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## US-TEMPLATE-EXPENSES-014: Import, export and backup

**As a** studio whose numbers come from files and go to the accountant,
**I want to** import a file into a sheet, download a sheet, bring an Excel workbook in and get a deleted row back,
**so that** my data is never locked in this app either.

**Status**: `[~]` Partial

**Area**: `OPS` · **E2E Spec**: `specs/templates/expenses/import-export-and-backup.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                              | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EXPENSES-072            | OPS-01 · Import CSV above the budgets adds the lines of a CSV file                                                                     | ✅     |
| APP-TEMPLATE-EXPENSES-073            | OPS-02 · Export CSV above the expenses downloads expenses.csv, a header and one line per row                                           | ✅     |
| APP-TEMPLATE-EXPENSES-074            | OPS-03 · the template tells, in the scaffold notes, how to bring an Excel workbook in with sovrium import                              | ⏳     |
| APP-TEMPLATE-EXPENSES-075            | OPS-04 · the Trash page of the sidebar lists a deleted expense, and Restore puts it back on the sheet                                  | ✅     |
| APP-TEMPLATE-EXPENSES-093            | OPS-01 · the scaffold ships next year budget lines as an Excel workbook and names the sovrium import that brings them in               | ✅     |
| APP-TEMPLATE-EXPENSES-094            | OPS-01 · a file brought in with sovrium import and its page is listed under All tables in the sidebar, and one press opens its records | ✅     |
| APP-TEMPLATE-EXPENSES-OPS-REGRESSION | Rows come in and go out as the template wires them                                                                                     | ✅     |

### Implementation References

- Template config: `src/templates/expenses/library/block/`, `src/templates/expenses/config/pages/_shell.yaml`, `src/templates/expenses/template.yaml`
- E2E spec: `specs/templates/expenses/import-export-and-backup.spec.ts` (helpers in `specs/templates/expenses/harbourline.ts`)

---

## Areas with no criterion

The native mobile apps (area `MOB`) are in scope but neither the engine nor the template offers them,
so the area has no story and its row is listed here.

### Needs a capability

| Row    | Capability                  | Gap record |
| ------ | --------------------------- | ---------- |
| MOB-01 | Native iOS and Android apps | DEC-1318   |
