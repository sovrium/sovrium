# Order management template — the Alder & Pine Supply demo

> **Feature Area**: Templates - Order management
> **Config**: `src/templates/order-management/app.yaml` (+ `config/`, `library/`, `seed/`)
> **E2E Specs**: `specs/templates/order-management/order-management.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template order-management` scaffolds the back office of a small business that takes orders,
on its own server: a customer list with the selected customer beside it at its
own address, an orders grid whose drawer lists the refund requests filed on an order and files a
new one, an approvals queue that asks the right person to decide each refund, an overview over a
period the reader picks, a settings row the team edits while the app runs, the workflow behind
the approvals and every run of it, and every way to sign in. This file is its behavioural
contract: what a person who scaffolds the template, with or without its demo, must be able to do,
on which page, with which figures on the screen. Nothing here restates a pixel.

The demo is **Alder & Pine Supply**, a fictional furniture supplier. Rosa Lindqvist (admin), Theo
Marchand (ops) and Nina Okafor (viewer) work six trade customers, seven orders and three refund
requests already decided. Every date in `seed/` is relative to the day the seed runs.

What the template proves, and what it deliberately does not:

- It proves a back office built from configuration: a master–detail pair whose
  detail has an address; a record opened in a drawer with its children and a form to file one
  more; an approval that knows who may decide which amount, read from a setting the team edits;
  a dashboard whose period is part of the address; columns a role does not read, absent from the
  page, the drawer and the API alike.
- It proves that a team leaving Retool lands somewhere: the template scaffolds without its demo,
  says on every page that it is empty, and takes a Retool workflow export and a classic app's
  ToolScript ZIP through `sovrium import`, and a Retool Database through `sovrium import fetch`.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own.
  That an approval step pauses a run, that a field permission hides a column, or that a page
  `window` reads `?period=` is proven by the platform's own stories; here it is proven that this
  template wires them where its storyline needs them.
- There is no drag-and-drop editor, no query library and no transformer. A page is a file under `config/pages/`, a
  query is a data source on a component, and a workflow is a file under `config/automations/`.

### Two kinds of story

- **US-TEMPLATE-ORDER-MANAGEMENT-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-ORDER-MANAGEMENT-002 to 014** go beyond the storyline, one story per area (`DAT` to `OPS`),
  one criterion per row. A row is one capability of its area: one the template does (level `a`) has
  a passing criterion asserting what it does; one the engine does but the template does not (level
  `b`) has a pending criterion (`test.fixme`) saying what the template must add; one the engine cannot
  do (level `c`) has no criterion and sits in the story's "Needs a capability" table. Each
  criterion starts with its row id. The rule is in
  [`../README.md`](../README.md#stories-by-area). The rows Sovrium rules out by
  product design (level `d`, DEC-1324) get no criterion.

### The seeded accounts

| Account                            | Role   | Password                            |
| ---------------------------------- | ------ | ----------------------------------- |
| `rosa.lindqvist@alderpine.example` | admin  | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `theo.marchand@alderpine.example`  | ops    | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `nina.okafor@alderpine.example`    | viewer | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed; the first administrator comes from `AUTH_ADMIN_*` and the demo accounts from
`seed/users.yaml`. Everyone signed in reads the customers, the orders and the refund requests; a
viewer reads no cost and no margin. Ops and admins file refund requests; only the refund-approval
workflow, or an admin, writes a decision. Approvals is for ops and admins; Settings, Workflows and
Run history are for admins. Any other reader of those pages is answered 404.

### Figures the seed must produce

| Figure                 | Value                                                                 |
| ---------------------- | --------------------------------------------------------------------- |
| Records                | 6 customers, 7 orders, 3 refund requests, 1 settings row, 1 statement |
| Refund requests        | all three decided (two approved, one rejected); none waiting at start |
| Refund threshold       | 200 EUR: up to it ops (or an admin) decide, above it an admin only    |
| AP-1042                | Alder & Pine Studio, 1,290.00 EUR, Shipped, six days old              |
| Orders on the overview | 4 over the last 7 days, 5 over 30, 7 over 90                          |

There are seven orders, one more than the six the sample rule allows a table, for the Deliveries
page: its calendar shows paid orders only and needs three of them, and the other four show the
orders shipped, cancelled and refunded. A criterion that needs more orders files its own.

---

## US-TEMPLATE-ORDER-MANAGEMENT-001: Order management

The storyline: the Alder & Pine Supply back-office demo, end to end. (The title is the template's
name so that this story keeps mapping to `specs/templates/order-management/order-management.spec.ts`.)

**As a** small operations team that runs its customers, orders and refunds in a tool it does not host,
looking at Sovrium to host its own,
**I want to** scaffold the template, seed it, sign in as each role, choose a customer and read it
beside the list, file a refund from an order, watch the request reach the person its amount calls
for and be decided there, see what a viewer is not shown, change the overview's period, then
start the same app empty and bring my workflows, apps and database into it,
**so that** I can tell, without writing any configuration first, whether my back office and its
approval rules survive the move.

**Status**: `[x]` Complete

### Storyline

1. **Sign in** — the sign-in page names Alder & Pine Supply and offers a password, a passkey, a
   link by email and single sign-on; every working page sends a stranger there.
2. **Customers** — Theo (ops) opens Customers: no customer is selected; he chooses Alder & Pine
   Studio and it opens beside the list at `/customers/<id>`, with its plan, its figures and its
   latest orders, AP-1042 among them.
3. **A refund is filed** — Theo opens AP-1042 in the orders drawer and, under Refund requests,
   files 290 EUR for a table that arrived damaged. The request waits for a decision and carries
   the moment it came in.
4. **The right person decides** — a 90 EUR request reaches Theo's Approvals; the 290 EUR one does
   not, since it is above the 200 EUR threshold in Settings, and waits in Rosa's.
5. **The decision is written** — Theo approves the 90; Rosa approves the 290. Each request reads
   Approved, with who decided it, and its order reads Refunded.
6. **Roles** — Nina (viewer) reads the orders without Cost and Margin, in the grid and through
   the API; Approvals and Settings answer her 404, and Settings answers Theo 404.
7. **The period** — the overview reads 4, 5 and 7 orders over 7, 30 and 90 days, the current
   period marked.
8. **Starting empty** — the template scaffolded without its demo carries no seed, validates,
   boots and says on each page what fills it.
9. **My data lands** — a Retool workflow export lands switched off on Workflows; a classic app's
   ToolScript ZIP lands as pages that serve; a Retool Database fetched with `sovrium import fetch`
   lands as tables under a prefix beside the template's own.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                              | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-001        | The template validates and boots, its sign-in page names Alder & Pine Supply and offers a password, a passkey, a link by email and single sign-on, every working page sends an anonymous visitor to sign in, and the records API lists nothing to them | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-002        | Ops open Customers with no customer selected, choose Alder & Pine Studio, and read it beside the list at its own address: its plan, its lifetime value and order count, and its latest orders with AP-1042                                             | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-003        | Ops file a 290 EUR refund on AP-1042 from the order drawer's Refund requests section; the request is listed there, waits for a decision, carries the moment it came in, and the overview lists it as waiting                                           | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-004        | A request within the 200 EUR threshold reaches the ops reader's Approvals and an admin's; a request above it reaches only the admin's                                                                                                                  | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-005        | Ops approve the small request and an admin approves the large one on Approvals; each request reads Approved with who decided it, its order reads Refunded, and the request leaves the queue for Decided                                                | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-006        | A viewer reads the orders without Cost and Margin, in the grid and through the API, and is answered 404 on Approvals; Settings opens read-only to ops and a viewer, with no Add settings and a change refused, and an admin reads it                   | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-007        | The overview reads 4, 5 and 7 orders over the last 7, 30 and 90 days as the reader switches the period, and marks the current period                                                                                                                   | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-008        | Scaffolded with --no-demo, the template carries no seed, validates and boots, and its customers, orders, refunds, approvals, settings and overview pages each say they are empty                                                                       | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-009        | Into the empty scaffold, a Retool workflow export lands switched off on Workflows, a classic app's ToolScript ZIP lands as pages that serve, and a Retool Database fetched with sovrium import fetch lands under a prefix                              | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with Retool's exports imported into it                                                                                                                               | ✅     |

### Needs a capability

None blocks the storyline: every step of it is built from shipped configuration, with the
workarounds below. Each row is a platform gap with its recorded decision. The template spec asserts
none of them.

| Gap                                                                                                                                                       | Severity | What the template does meanwhile                                                                                     | Decision |
| --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------------- | -------- |
| An approval step inside a `path` branch, once resolved, starts a fresh run that requests the approval again instead of resuming                           | High     | A `data/set` step computes the approver role from the amount and the threshold; one approval sits at the top level   | DEC-1290 |
| A resolved approval resumes in a new run row; the original run stays waiting in the run history, and earlier steps' outputs read empty in the resumed run | Medium   | The steps after the approval read only the trigger (`trigger.data.record.for_order.id`); Run history shows both rows | DEC-1291 |
| A drawer's related create form sends a field's `default: $now` literally                                                                                  | Medium   | `requested_at` has no default; the workflow stamps it as its first write                                             | DEC-1292 |
| The `auth-sign-in` library block carries an arbitrary class the template gate refuses                                                                     | Low      | The sign-in page is the block's content written as `config/pages/sign-in.yaml`, without that class                   | DEC-1294 |
| List and related metadata print an option's stored value, not its label; the related create button reads New record                                       | Low      | Option values are written as people read them; the button reads New record                                           | DEC-1295 |
| No visibility condition on "this data source is empty"                                                                                                    | Low      | Settings offers Add settings even when the row exists                                                                | DEC-1296 |
| An imported classic-app text keeps its markdown heading marks                                                                                             | Low      | The migrate notes call the imported screens a starting point to bind and tidy                                        | DEC-1297 |

### Implementation Notes

- The spec boots `src/templates/order-management/app.yaml` itself and seeds it with
  `sovrium seed src/templates/order-management/app.yaml --today <the day the spec runs>` into a private data
  directory, so the overview's period figures read the seed as it was written.
- The criteria that file refunds each file their own, named by a reason of their own, so they
  read the same whichever runs first; the decision criterion files its pair before deciding it.
  Filing through the records API as ops is what the drawer's related form sends; the drawer
  itself is driven once, in the filing criterion.
- The approval queue is the platform's own record of the paused approval steps, read as the
  reader. The routing criterion reads it through `/api/automations/approvals` as each reader, and
  the decision criterion through the Approvals page's Approve button and its confirmation.
- The import criterion uses the pinned Retool workflow export, the pinned ToolScript sample
  packed as the ZIP Retool writes (its licence file left out), and the Retool Database stand-in
  of `specs/fixtures/retool-database.ts`, a scratch PostgreSQL loaded from the pinned contract.
  Its `customers` and `orders` tables are named like the template's own, so they land under
  `--prefix retool_`. No spec calls Retool.

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- Toolbars and sign-in blocks: `src/templates/order-management/library/block/`
- Seed: `src/templates/order-management/seed/`, `seed/users.yaml` for the three accounts
- E2E spec: `specs/templates/order-management/order-management.spec.ts`

---

## US-TEMPLATE-ORDER-MANAGEMENT-002: Tables and their columns

**As a** small operations team bringing its back office from another database,
**I want to** keep my customers, orders, refund requests and settings in tables of their own, linked by keys, each column of its kind, with the files the team uploads beside them,
**so that** the data my back office runs on keeps its shape when it moves.

**Status**: `[x]` Complete

**Area**: `DAT` · **E2E Spec**: `specs/templates/order-management/tables-and-their-columns.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                             | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-010            | DAT-01 · four tables, customers, orders, refunds and settings, each record under a key of its own                                                                                     | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-011            | DAT-02 · an order points at its customer, the customer counts its orders back, and a refund names its order                                                                           | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-012            | DAT-03 · an order keeps a total in euros, a placing date and time and a status, a customer a plan, a monthly amount and notes                                                         | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-013            | DAT-04 · a second order under a reference already in use is refused                                                                                                                   | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-014            | DAT-05 · a delivery photo uploaded on an order is kept in the documents bucket and served back as uploaded                                                                            | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-112            | DAT-03 · an order keeps its pieces as a whole number, white-glove delivery as yes or no and its line items as JSON, and a statement is keyed by a UUID and lists its order references | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-126            | DAT-03 · an order saved with no Placed date, from New order or through the API, is given the moment it was saved, a real date and time and never the text $now                        | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-015            | DAT-06 · the scaffold .env.example offers DATABASE_URL, which keeps the four tables in a PostgreSQL database of the team                                                              | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-DAT-REGRESSION | The tables and their columns hold what the template declares                                                                                                                          | ✅     |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/tables-and-their-columns.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-003: Lists, charts and detail panels

**As a** member of the operations team who reads the customers and orders all day,
**I want to** search and sort a list, read the selected customer beside it, see the figures and the charts of the period, and find the orders on a calendar, a map or cards,
**so that** I find the customer or the order I need at once.

**Status**: `[x]` Complete

**Area**: `VEW` · **E2E Spec**: `specs/templates/order-management/lists-charts-and-detail-panels.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                            | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-016            | VEW-01 · the customers list opens sorted by name, and searching it keeps the customers that match                    | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-017            | VEW-02 · the overview charts revenue by day and a customer its spend by month                                        | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-018            | VEW-03 · a customer chosen in the list shows its plan, country, billing email and two figures beside it              | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-019            | VEW-04 · the overview shows revenue, orders, refunds requested and the requests waiting as four figures              | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-020            | VEW-08 · every page shows the business mark and name above a sidebar whose entries carry their icons                 | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-021            | VEW-05 · Deliveries places each order on a calendar by its delivery date and on a timeline from dispatch to delivery | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-022            | VEW-06 · the customer map draws a pin per customer at its location, each named in the list beside it                 | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-023            | VEW-07 · Customer cards shows a card per customer, and the same customers as a compact list                          | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-VEW-REGRESSION | The lists, charts and detail panels the template ships                                                               | ✅     |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/lists-charts-and-detail-panels.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-004: Records and editing

**As a** member of the operations team who adds and corrects records,
**I want to** add, edit and delete records where I read them, change several cells at once, attach a photo and leave a note on an order,
**so that** the daily corrections are as quick as in a spreadsheet.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/order-management/records-and-editing.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                       | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-024            | REC-01 · the admin finds the four tables in the console and opens the orders with their rows                                    | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-025            | REC-03 · ops add a customer from New customer, and only the admin deletes it                                                    | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-026            | REC-02 · the orders grid is edited in place, one cell saved on Enter and its value filled down over two more orders in one drag | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-027            | REC-04 · a delivery photo chosen in the order drawer is uploaded and shown back on the order                                    | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-028            | REC-05 · a comment written on a customer page is listed under its author, a viewer reads it, and a comment she sends is refused | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-113            | REC-01 · ops search, filter and sort the orders grid, then change an order in its cell, and the order keeps it                  | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-REC-REGRESSION | Records are opened, added and deleted as the template wires them                                                                | ✅     |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/records-and-editing.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-005: Forms and inputs

**As a** member of the operations team who files requests through forms,
**I want to** fill forms that check each field, edit the settings with the right input for each value, go through a long form step by step, and take requests from outside the team,
**so that** what reaches the tables is complete and right the first time.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/order-management/forms-and-inputs.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                               | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-029            | FRM-01 · the refund form under an order asks for an amount and a reason, and a request missing either is refused                                                                                                        | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-030            | FRM-02 · the settings drawer edits the company name, the support email and the threshold, each as its kind                                                                                                              | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-031            | FRM-04 · the template adds a New customer wizard at /customers/new, in three steps                                                                                                                                      | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-032            | FRM-05 · the Return request form sends a visitor to sign in, offers a contact her own company orders only, files her request on one of them once and says it is sent, and refuses another company order, filing nothing | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-FRM-REGRESSION | The forms the template ships validate and edit as declared                                                                                                                                                              | ✅     |

### Needs a capability

| Row    | Capability                          | Gap record |
| ------ | ----------------------------------- | ---------- |
| FRM-03 | A form generated from a JSON schema | unrecorded |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/forms-and-inputs.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-006: Workflows and approvals

**As a** team that decides each refund by a rule,
**I want to** have each refund request asked of the right person, decided and written back, every run kept, and schedules, webhooks, emails, PDFs, waits and an AI step where my workflows use them,
**so that** the rules my back office follows run on their own after the move.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/order-management/workflows-and-approvals.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                   | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-033            | AUT-05 · a request filed already decided asks nobody, and a rejected request leaves its order as it was                                                                                                     | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-034            | AUT-07 · the workflow reads the threshold from Settings and the order it is about, naming the order in the request                                                                                          | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-035            | AUT-10 · a request above the threshold waits for an admin, whose approval writes Approved on it and marks the order Refunded                                                                                | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-036            | AUT-11 · Workflows shows the refund approval switched on, and Run history lists its run, which opens step by step                                                                                           | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-037            | AUT-01 · the Stale orders check runs every morning, and its run lists the orders still Paid three days after they were placed                                                                               | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-038            | AUT-02 · Order intake files an order sent with the storefront token and answers its reference, answers 401 without the token and 422 naming a missing customer                                              | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-039            | AUT-03 · accepting an invitation starts the Welcome workflow, whose run names the new teammate and emails her the first steps                                                                               | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-040            | AUT-04 · the template adds a code step to the refund approval that rounds the amount to whole euros before asking                                                                                           | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-041            | AUT-06 · Monthly statements loops over the customers and writes one statement for each                                                                                                                      | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-042            | AUT-08 · an approved refund runs Mark order refunded, whose own run marks the order Refunded                                                                                                                | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-043            | AUT-09 · the refund approval retries a failing run three times, then Refund approval failed takes it as its error handler                                                                                   | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-044            | AUT-12 · the template emails the customer billing address when its refund is approved                                                                                                                       | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-045            | AUT-13 · the scheduled Monthly statements, the Order intake webhook and a return request from the portal run as the Automation account, which their runs name, and what it writes is signed by that account | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-046            | AUT-14 · Make invoice in the order row menu writes the order as a PDF into its Invoice field                                                                                                                | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-047            | AUT-15 · the Refund reminder starts on a new request and waits two days before reminding the admins                                                                                                         | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-048            | AUT-16 · the template adds an AI step to the refund approval that writes a one-line summary of the reason                                                                                                   | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-127            | AUT-12 · whoever asked for a refund is emailed its outcome, approved or rejected, whoever decided it                                                                                                        | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-128            | AUT-10 · nobody approves a refund of her own: her approval is not applied and the request is asked again of finance, where an admin may decide it, and approving it a second time rejects it                | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-AUT-REGRESSION | The refund approval and its run history work as the template wires them                                                                                                                                     | ✅     |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/workflows-and-approvals.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-007: Pages, navigation and branding

**As a** team that works in its back office all day,
**I want to** move between the pages each role may open, open records in drawers, confirm what matters and be told it worked, on the colours and the name of my business, from a phone too,
**so that** the people using the back office find their way without being shown.

**Status**: `[x]` Complete

**Area**: `APP` · **E2E Spec**: `specs/templates/order-management/pages-navigation-and-branding.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                              | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-049            | APP-01 · each role gets a sidebar of the pages it may open and those only, admin twelve, finance and ops nine, a viewer six, the current one marked                                    | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-050            | APP-02 · the customer page lays the list and the detail side by side, the detail in sections for its spend and its latest orders                                                       | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-051            | APP-03 · the customer toolbar offers Export CSV, Import CSV and New customer, which opens the customer drawer                                                                          | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-052            | APP-04 · an order opens in a drawer at its own address with its refund requests, and Escape closes it                                                                                  | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-053            | APP-05 · Approve asks to confirm, then says in a toast that the approval is recorded                                                                                                   | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-054            | APP-06 · one customer toolbar block serves both customer pages                                                                                                                         | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-055            | APP-07 · the pages wear the template green as their primary colour                                                                                                                     | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-056            | APP-08 · the sign-in page carries the app mark, its name, its title and its favicon                                                                                                    | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-057            | APP-13 · a customer has an address of its own, and the overview period is part of its address                                                                                          | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-058            | APP-14 · the admin opens the console command palette with Ctrl K and finds a page by typing                                                                                            | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-059            | APP-15 · on a phone the sidebar becomes a Menu button opening the same entries                                                                                                         | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-129            | APP-15 · on a phone, ops open Order actions from the order and run an action from its page, while a finance lead is offered neither and the page is not hers                           | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-060            | APP-09 · Jo of Fjord Hotel Group reads her company orders only on the portal, and an admin invites a contact for Dune Architects from Team, who accepts and reads Dune orders only     | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-061            | APP-10 · the scaffold .env.example offers SOVRIUM_FRAME_ANCESTORS, the origins allowed to frame the app pages in another tool                                                          | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-062            | APP-11 · Deliveries frames the carrier live status page from the carrier site                                                                                                          | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-063            | APP-12 · the team pages read in French under /fr/, the sidebar, the orders heading, columns, toolbar and statuses, an order row menu and its drawer with its action and its empty list | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-064            | APP-16 · the scaffold .env.example offers BASE_URL, the public address of the app on its own domain                                                                                    | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-114            | APP-07 · beside its green theme, the template restyles every badge of the app in its design, and each status badge wears those classes                                                 | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-APP-REGRESSION | The pages, the navigation and the branding the template ships                                                                                                                          | ✅     |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/pages-navigation-and-branding.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-008: Accounts, roles and access

**As a** admin who decides who may see and do what,
**I want to** give each person a role, keep pages, columns and decisions to the roles that may have them, enforced on the data, and let people sign in with two steps or a link,
**so that** nobody reads or changes what is not theirs, whatever page or API they use.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/order-management/accounts-roles-and-access.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                           | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-065            | ACC-01 · seven people across five roles, admin, finance, ops, viewer and customer, finance, ops and customer being roles the template declares                                                                                                      | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-066            | ACC-02 · Approvals opens for ops and the admin and answers a viewer 404 with no link to it, while Settings opens for the whole team                                                                                                                 | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-067            | ACC-04 · the data itself refuses a viewer the cost and the margin, ops a decision and a viewer a refund request                                                                                                                                     | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-068            | ACC-05 · a viewer turns two-step sign-in on herself from Your account, her next sign-in asks for her code on the two-step page, and the code lets her in                                                                                            | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-069            | ACC-06 · Email me a sign-in link sends Theo a link that signs him in with no password                                                                                                                                                               | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-070            | ACC-03 · Mia, the finance lead, changes the refund threshold while the people and the team page stay closed to her, and ops may not change it                                                                                                       | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-071            | ACC-07 · an admin sets an approval limit for each person, Theo 200 and Mia 5000, and Within your limit on Approvals lists the requests the limit of whoever is signed in covers                                                                     | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-072            | ACC-08 · on Team an admin archives Sam, who can no longer sign in, then restores her, who can again                                                                                                                                                 | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-118            | ACC-04 · every role reads, adds, edits and deletes customers as its rules say, and a customer contact reads none of them, nor any comment the team writes on them                                                                                   | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-119            | ACC-04 · every role reads and writes orders as its rules say, a viewer and a contact never reading cost or margin, a contact her company orders only and never the team notes                                                                       | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-120            | ACC-04 · the team reads refund requests, admin, finance and ops file them, only admin and finance edit and decide, and a contact or a member finds no table                                                                                         | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-121            | ACC-04 · the team reads the settings, a viewer the company name and the threshold too, and opens their page, only an admin adds them, admin and finance change them, ops and viewers are refused a change, and a contact or a member finds no table | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-122            | ACC-04 · admin, finance and ops read the statements and see them on the customer page, admin and ops write them, and a viewer, a contact or a member finds none                                                                                     | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-123            | ACC-04 · a viewer, a contact and a member are refused the warehouse stock, by the API and by its page, before anything is read                                                                                                                      | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-ACC-REGRESSION | The accounts, roles and access rules the template declares                                                                                                                                                                                          | ✅     |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/accounts-roles-and-access.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-009: Administration, sign-on and monitoring

**As a** admin who runs the back office for the company,
**I want to** sign people in through the company identity provider, keep sign-up closed, read who changed what, keep the secrets out of the files, and know where errors go,
**so that** the app is run the way the company runs its other tools.

**Status**: `[~]` Partial

**Area**: `ADM` · **E2E Spec**: `specs/templates/order-management/administration-sign-on-and-monitoring.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                      | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-073            | ADM-01 · Use single sign-on opens a page that sends a work email to the company identity provider                                                                                                                              | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-074            | ADM-02 · sign-up stays closed, even to a company address, and single sign-on is limited to the company domain                                                                                                                  | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-075            | ADM-05 · the activity log names Theo on the customer he changed                                                                                                                                                                | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-076            | ADM-06 · the console overview welcomes the admin and counts the people                                                                                                                                                         | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-077            | ADM-08 · the single sign-on client is read from SSO_CLIENT_ID and SSO_CLIENT_SECRET, which the scaffold lists                                                                                                                  | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-078            | ADM-12 · the app keeps its records in its own data directory and validates before it starts                                                                                                                                    | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-079            | ADM-03 · the directory provisions a person over SCIM and adds her to Finance, her first sign-in through the company identity provider opens that account under the role her group maps to, and a first sign-in alone makes one | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-080            | ADM-04 · the template turns on provisioning, so the identity provider lists the people over SCIM                                                                                                                               | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-081            | ADM-09 · the template tells, in its own notes, how to read its secrets from a secrets manager                                                                                                                                  | ⏳     |
| APP-TEMPLATE-ORDER-MANAGEMENT-082            | ADM-10 · the template tells, in its own notes, how to send its page events to the team analytics tool                                                                                                                          | ⏳     |
| APP-TEMPLATE-ORDER-MANAGEMENT-083            | ADM-11 · the scaffold .env.example offers SENTRY_DSN for errors and performance, and the OpenTelemetry endpoint for logs                                                                                                       | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-115            | ADM-02 · a session opened through the company identity provider ends eight hours after sign-in, a shift, while a password session goes on                                                                                      | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-ADM-REGRESSION | Sign-on and administration as the template declares them                                                                                                                                                                       | ✅     |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/administration-sign-on-and-monitoring.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-010: Integrations, the API and Git

**As a** team whose back office calls other systems and lives in Git,
**I want to** keep the app as files in a repository, reach the services and the MCP servers the team uses, share queries and code steps, and drive the app from the API and the editor,
**so that** the back office stays connected to the rest of the company.

**Status**: `[~]` Partial

**Area**: `INT` · **E2E Spec**: `specs/templates/order-management/integrations-the-api-and-git.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                              | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-084            | INT-14 · every table, page and workflow is a file a Git repository keeps, the data and the secrets left out                                                                                                                                            | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-085            | INT-02 · the template adds a carrier connection and a Track shipment action in each order row menu that calls it                                                                                                                                       | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-086            | INT-05 · the template declares the orders still to ship once, as an open_orders view the pages and the API read                                                                                                                                        | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-087            | INT-06 · a code step of the refund approval sorts each new request by its reason, a scratch into Damaged and a late delivery into Late                                                                                                                 | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-088            | INT-07 · Run history arrives with its runs, then reads them again every fifteen seconds and shows a new one without a reload                                                                                                                           | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-089            | INT-08 · Check stock in the order row menu asks the team stock service over HTTP for the order, and its run keeps the answer                                                                                                                           | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-090            | INT-11 · the template tells, in its own notes, how to add and remove people through the admin API                                                                                                                                                      | ⏳     |
| APP-TEMPLATE-ORDER-MANAGEMENT-091            | INT-12 · with MCP switched on, the console lists the tools of every table, and an AI client Nina connects is offered exactly what her viewer role reaches: reading the customers, the orders, the refunds and the settings, no statement and no change | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-092            | INT-13 · the template tells, in its own notes, how to edit the app from VS Code with the schema checking each file                                                                                                                                     | ⏳     |
| APP-TEMPLATE-ORDER-MANAGEMENT-093            | INT-16 · booted without the carrier MCP server declared, the support agent starts without its tools and Workflows tells the admin the carrier needs declaring in MCP_CLIENT_SERVERS                                                                    | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-110            | INT-01 · the stock table reads the warehouse PostgreSQL stock levels in place, and Stock lists them                                                                                                                                                    | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-111            | INT-09 · Print labels runs the label script on the warehouse server for an order, and its run keeps what the script printed                                                                                                                            | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-116            | INT-16 · with the carrier MCP server declared, Theo asks the support assistant where AP-1042 is, the carrier’s server receives track_shipment for AP-1042, its answer is the reply, and Workflows reads the carrier connected                          | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-125            | INT-16 · with the carrier MCP server declared, the Carrier status workflow run for AP-1047 asks the support assistant, the carrier’s server receives track_shipment for AP-1047, and the run keeps the answer                                          | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-117            | INT-02 · with the carrier, the stock service and the label server unset, Track shipment, Check stock and Print labels each end failed naming the variable to set, and Check stock says so in its error toast                                           | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-INT-REGRESSION | The app is files a repository keeps                                                                                                                                                                                                                    | ✅     |

### Needs a capability

| Row    | Capability                        | Gap record |
| ------ | --------------------------------- | ---------- |
| INT-04 | Connections through an SSH tunnel | unrecorded |
| INT-10 | Data streamed from a resource     | unrecorded |
| INT-15 | Message queues (Kafka, SNS, SQS)  | unrecorded |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/integrations-the-api-and-git.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-011: AI on the back office

**As a** team that uses AI on its orders and refunds,
**I want to** summarise a refund reason, ask an agent about an order from the records, keep its knowledge and its conversations, and chat with it on a page of the app,
**so that** the AI the team relies on is run by our own provider.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/order-management/ai-on-the-back-office.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-094           | AI-02 · the refund approval asks a model for a one-line summary of each new request, and the request drawer shows it under Summary                                       | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-095           | AI-03 · the support desk agent is listed, works as ops and reads the customers and the orders                                                                            | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-096           | AI-04 · the support desk is capped at twenty actions a minute and 200000 tokens a day, with a monthly allowance per member, and its conversations are kept for the admin | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-097           | AI-05 · the support desk answers from the return policy, a knowledge document the template ships                                                                         | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-098           | AI-06 · ops chat with the support agent on Assistant, and the scaffold names the AI provider, its key and its model for the operator to set                              | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-124           | AI-03 · only admin, finance and ops find the support agent and read its instructions, a viewer and a customer contact neither list it nor read it                        | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-AI-REGRESSION | AI on the back office, once the template uses it                                                                                                                         | ✅     |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/ai-on-the-back-office.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-012: Phones, passkeys and signatures

**As a** member of the team who works from a phone,
**I want to** install the back office as an app, sign in with my fingerprint, and take a delivery signature on an order,
**so that** the work away from a desk keeps going after the move.

**Status**: `[x]` Complete

**Area**: `MOB` · **E2E Spec**: `specs/templates/order-management/phones-passkeys-and-signatures.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                          | Status |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-099            | MOB-01 · the template declares itself installable, so the back office installs on a phone as an app                                | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-100            | MOB-05 · the sign-in page offers Sign in with a passkey                                                                            | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-101            | MOB-07 · from the order row menu, the delivery signature page takes a signature drawn in its well, and the order keeps the drawing | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-MOB-REGRESSION | Phones, passkeys and signatures, once the template uses them                                                                       | ✅     |

### Needs a capability

| Row    | Capability                                                 | Gap record |
| ------ | ---------------------------------------------------------- | ---------- |
| MOB-02 | Working offline on a phone                                 | DEC-1318   |
| MOB-03 | Push notifications to a phone                              | DEC-1318   |
| MOB-04 | The app published under the company name in the app stores | DEC-1318   |
| MOB-06 | NFC, barcode scanners and label printers                   | DEC-1318   |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/phones-passkeys-and-signatures.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-013: Templates, versions and environments

**As a** builder who maintains the back office,
**I want to** start from a template, release a version and go back to an earlier one, run a staging copy beside production, and check a change before it ships,
**so that** a change to the back office never surprises the team.

**Status**: `[~]` Partial

**Area**: `BLD` · **E2E Spec**: `specs/templates/order-management/templates-versions-and-environments.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                             | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-102            | BLD-05 · sovrium templates lists the template, which scaffolds with its demo or empty, and validates                  | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-103            | BLD-06 · the template tells, in its own notes, how to release a version and go back to an earlier one                 | ⏳     |
| APP-TEMPLATE-ORDER-MANAGEMENT-104            | BLD-07 · the template tells, in its own notes, how to run a staging copy beside production, with its own data         | ⏳     |
| APP-TEMPLATE-ORDER-MANAGEMENT-105            | BLD-08 · the scaffold ships a check of the approval rule and the exact command that runs it, which passes on the demo | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-BLD-REGRESSION | The template is listed and scaffolds                                                                                  | ✅     |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/templates-versions-and-environments.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)

---

## US-TEMPLATE-ORDER-MANAGEMENT-014: Import, export and moving

**As a** person responsible for the data,
**I want to** take the tables out as CSV and bring files in, copy the app to another instance, move it between servers and import a Google Sheet,
**so that** the data and the app are never stuck where they are.

**Status**: `[~]` Partial

**Area**: `OPS` · **E2E Spec**: `specs/templates/order-management/import-export-and-moving.spec.ts`

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                  | Status |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-ORDER-MANAGEMENT-106            | OPS-01 · Export CSV above the customers downloads customers.csv, a header and one line per customer, beside Import CSV                                                                                     | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-107            | OPS-02 · the template tells, in its own notes, how to copy the app and its workflows into another instance                                                                                                 | ⏳     |
| APP-TEMPLATE-ORDER-MANAGEMENT-108            | OPS-03 · the template tells, in its own notes, how to move the app and its data from one server to another                                                                                                 | ⏳     |
| APP-TEMPLATE-ORDER-MANAGEMENT-109            | OPS-04 · the notes name both roads for a Google Sheet, the CSV road adds the customers on Customers, and the direct road fetches the sheet and imports it under sheets_, its rows read once the app starts | ✅     |
| APP-TEMPLATE-ORDER-MANAGEMENT-OPS-REGRESSION | The customers go out as the template wires it                                                                                                                                                              | ✅     |

### Implementation References

- Template config: `src/templates/order-management/app.yaml`, `src/templates/order-management/config/`
- E2E spec: `specs/templates/order-management/import-export-and-moving.spec.ts` (helpers in `specs/templates/order-management/alder-pine.ts`)
