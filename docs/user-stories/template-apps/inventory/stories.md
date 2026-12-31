# Inventory template — the Copperleaf Tea Co. demo

> **Feature Area**: Templates - Inventory
> **Config**: `src/templates/inventory/app.yaml` (+ `config/`, `library/`, `seed/`)
> **E2E Specs**: `specs/templates/inventory/inventory.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template inventory` scaffolds an app that says what is in stock and what came in, on
your own server: four linked tables, a grid per table whose saved views each answer one named question, a
wide sheet that opens one row in place with every field labelled above its value, a board, a
gallery and a calendar over the same records, a dashboard built from the figures, and a short
signed-in form that writes into the stock ledger. This file is its behavioural contract: what a
person who scaffolds the template, with or without its demo, must be able to do, on which page,
with which figures on the screen. Nothing here restates a pixel.

The demo is **Copperleaf Tea Co.**, a fictional loose-leaf tea wholesaler. Sam Whitlow (admin) and
Lena Marsh (member) keep its products, suppliers, warehouses and stock movements in four tables,
filled with 25 records. Every date in `seed/` is relative to the day the seed runs, so
`sovrium seed --today <day>` pins them; prices are in pounds sterling.

What the template proves, and what it deliberately does not:

- It proves a stock kept in linked tables, built from configuration: one table looked at several
  ways (grid, board, gallery, calendar), saved views that are named questions shared by everyone,
  a row expanded in place, linked records, a stock figure that adds itself up from a ledger, a
  toolbar to search and filter, and a form view feeding a table.
- It proves that a team leaving Baserow lands somewhere: the template scaffolds without its demo,
  says on every grid what to do first, and takes a Baserow database through
  `sovrium import --pages`.
- Hosting it yourself is the template's positioning, carried by its copy (`template.yaml`), not a
  behaviour any criterion asserts.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That
  a grid groups rows, that a rollup sums or that a form writes a row is proven by the platform's
  own stories; here it is proven that this template wires them where its storyline needs them.
- Kanban, calendar, gallery and form views of an imported database are reported by the import, not
  rebuilt; the template shows how to rebuild them as pages.

### Two kinds of story

- **US-TEMPLATE-INVENTORY-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-INVENTORY-002 to 014** go beyond the storyline, one story per area (`DAT` to `OPS`),
  one criterion per row. A row is one capability of its area: one the template does (level `a`) has
  a passing criterion asserting what it does; one the engine does but the template does not (level
  `b`) has a pending criterion (`test.fixme`) saying what the template must add; one the engine cannot
  do (level `c`) has no criterion and sits in the story's "Needs a capability" table. Each
  criterion starts with its row id. The rule is in
  [`../README.md`](../README.md#stories-by-area).

### The seeded accounts

| Account                          | Role   | Password                            |
| -------------------------------- | ------ | ----------------------------------- |
| `sam.whitlow@copperleaf.example` | admin  | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `lena.marsh@copperleaf.example`  | member | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed; the first administrator comes from `AUTH_ADMIN_*` and the demo accounts from
`seed/users.yaml`. Everyone signed in reads every table. A member records movements and edits a
product; only an admin adds or deletes a product, edits a supplier or a warehouse, or corrects a
movement already on the ledger.

### Figures the seed must produce

| Figure               | Value                                                             |
| -------------------- | ----------------------------------------------------------------- |
| Records              | 25: 5 suppliers, 2 warehouses, 6 products, 12 movements           |
| Stock value          | £2,062.40 (unit price × on hand, summed)                          |
| Units in stock       | 205 (the signed movements, summed)                                |
| Below reorder level  | 3: Peppermint leaf 100 g, Sencha 100 g, Assam breakfast tea 250 g |
| Movements this week  | 2 (three and five days before the seed day)                       |
| Products by category | Black tea 2 · Green tea 2 · Herbal 1 · Accessories 1              |
| Movements by kind    | Received 6 · Dispatched 6; Leeds 6 · Bristol 6                    |

---

## US-TEMPLATE-INVENTORY-001: Inventory

The storyline: the Copperleaf Tea Co. stock demo, end to end. (The title is the template's name so
that this story keeps mapping to `specs/templates/inventory/inventory.spec.ts`.)

**As a** small operations team that wants to know what is in stock and what came in,
**I want to** scaffold the template, seed it, sign in and find my tables as grids whose saved views
answer my questions, open a row wide in place, see the same records as a board, a gallery and a
calendar, record a delivery with a short form and watch the stock move, then start the same app
empty and bring my own Baserow database into it,
**so that** I can tell, without writing any configuration first, whether my records and my way of
working survive the move.

**Status**: `[x]` Complete

### Storyline

1. **Dashboard** — the stock value, the products below their reorder level, the movements this
   week and the units in stock; what to reorder; the latest movements.
2. **A grid and its questions** — the products with their totals; Below reorder level keeps the
   three to reorder; Grouped by category groups them; the ledger's Deliveries only and Grouped by
   warehouse do the same for the movements.
3. **The toolbar** — a search narrows the grid, a category facet and a filter bar sit beside it,
   with export, import and New product.
4. **A row opened wide** — TEA-ASM-250 opens in a sheet titled by its SKU, every field labelled,
   its supplier named.
5. **Other ways of looking** — the products by category on a board, each card saying its stock
   state; the products as cards; the movements on a calendar, named by product.
6. **Roles** — Lena, a member, edits a product but cannot add one, edit a supplier or delete a
   movement.
7. **The form view** — Lena records 48 units of the Assam tea into Leeds; the ledger opens with it,
   and the tea leaves the Below reorder level view.
8. **My data lands** — the same template scaffolded without its demo says what to do first, and a
   Baserow database imported with `--pages` shows up as pages of its own.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                  | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-001        | The template validates and boots, its sign-in page names the app Copperleaf Tea Co., every workspace page sends an anonymous visitor to sign in, the delivery form sends a stranger to sign in with the form as the way back, and the records API lists nothing to them    | ✅     |
| APP-TEMPLATE-INVENTORY-002        | Both seeded accounts, the admin and the member, sign in and land on the Dashboard, whose sidebar offers each table's grid they may open (the suppliers grid to the admin only), the products by category, the product gallery, the movement calendar and the delivery form | ✅     |
| APP-TEMPLATE-INVENTORY-003        | The Dashboard shows four figures read from the tables (£2,062.40 of stock, 3 below reorder level, 2 movements this week, 205 units), the three products to reorder and the latest movement                                                                                 | ✅     |
| APP-TEMPLATE-INVENTORY-004        | Each saved view of a grid answers one named question: on Products, Below reorder level keeps the three to reorder and Grouped by category groups the six; on the ledger, Deliveries only keeps 6 of 12 and Grouped by warehouse groups them                                | ✅     |
| APP-TEMPLATE-INVENTORY-005        | The toolbar above the Products grid offers search, a category facet, export, import and New product, and a search narrows the grid to the matching product or says that nothing matches                                                                                    | ✅     |
| APP-TEMPLATE-INVENTORY-006        | A product row opens wide in a sheet titled by the product name, showing every field with its label, its SKU and its supplier                                                                                                                                               | ✅     |
| APP-TEMPLATE-INVENTORY-007        | The board holds the products in a column per category with each card saying its stock on hand and state, the gallery shows a card per product, and the calendar shows the movements named by product; a card or an event opens its record                                  | ✅     |
| APP-TEMPLATE-INVENTORY-008        | A member who records a delivery with the signed-in form at /forms/record-delivery lands on the ledger with the delivery as its first row, and the product leaves the Below reorder level view                                                                              | ✅     |
| APP-TEMPLATE-INVENTORY-009        | A member edits a product, but adding a product, editing a supplier or deleting a movement answers 404 and changes nothing                                                                                                                                                  | ✅     |
| APP-TEMPLATE-INVENTORY-010        | Scaffolded with --no-demo, the template carries no seed, validates and boots, each grid shows its empty message with the next step to take, and the dashboard reads zero and says what fills each list                                                                     | ✅     |
| APP-TEMPLATE-INVENTORY-011        | A Baserow database fetched with sovrium import fetch and imported into the empty scaffold with --write --apply --pages shows a page per imported table listing its rows, a row opening in the drawer, beside the template's own pages                                      | ✅     |
| APP-TEMPLATE-INVENTORY-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with a Baserow database imported into it                                                                                                                                                 | ✅     |

### Implementation Notes

- The spec boots `src/templates/inventory/app.yaml` itself and seeds it with
  `sovrium seed src/templates/inventory/app.yaml --today <the day the spec runs>` into a private data
  directory. The seed day is the real day because "Movements this week" is filtered on the
  server's own `$today`. The calendar criterion pins the browser clock to the latest seeded
  movement, so the month on screen holds it whatever the day of the month.
- Criteria that write (the delivery form, the member's product edit) put the seed back
  afterwards, because several criteria share one booted app.
- The import criterion uses the fake vendor server's Baserow database (a companies and a contacts
  table); no spec calls Baserow. Kanban, calendar, gallery and form views of the database are
  reported by the import, as `template.yaml`'s `migrate` notes say.
- The toolbar's library block declares `role: toolbar`; the rendered page exposes it as a group
  named "Product controls", which is what the spec reads.
- "Label above value" in the sheet is the design target's layout; the spec asserts each field's
  label and value are shown, never their position.

### Implementation References

- Template config: `src/templates/inventory/app.yaml`, `src/templates/inventory/config/`
- Toolbars: `src/templates/inventory/library/block/`
- Seed: `src/templates/inventory/seed/`, `seed/users.yaml` for the two accounts
- E2E spec: `specs/templates/inventory/inventory.spec.ts`

---

## US-TEMPLATE-INVENTORY-002: Tables and fields

**As a** stock team bringing its tables from the tool it keeps them in,
**I want to** keep every kind of field my tables hold today (text, numbers, dates, people, files, choices, links, lookups, counts, rollups and formulas) in the template's four tables,
**so that** no column of my stock data is left behind or flattened into plain text.

**Status**: `[~]` Partial

**Area**: `DAT` · **E2E Spec**: `specs/templates/inventory/tables-and-fields.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                     | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-012            | DAT-01 · four linked tables, each record named by its first field                                                                                             | ✅     |
| APP-TEMPLATE-INVENTORY-013            | DAT-02 · a supplier keeps a contact email and a phone number, and a product its notes as long text                                                            | ✅     |
| APP-TEMPLATE-INVENTORY-014            | DAT-03 · a movement numbers itself, a product keeps a reorder level and a supplier a rating out of five                                                       | ✅     |
| APP-TEMPLATE-INVENTORY-015            | DAT-04 · a movement keeps the day it happened and a product the moment it was last modified                                                                   | ✅     |
| APP-TEMPLATE-INVENTORY-016            | DAT-05 · a movement names the team member who recorded it                                                                                                     | ✅     |
| APP-TEMPLATE-INVENTORY-017            | DAT-07 · a product opens with a place to drop its photos                                                                                                      | ✅     |
| APP-TEMPLATE-INVENTORY-018            | DAT-08 · a product has one category from a list, and a movement one kind                                                                                      | ✅     |
| APP-TEMPLATE-INVENTORY-019            | DAT-09 · a movement links to its product and its warehouse, and a product lists its movements back                                                            | ✅     |
| APP-TEMPLATE-INVENTORY-020            | DAT-10 · a product sums its movements into its stock on hand, and a supplier counts the products it supplies                                                  | ✅     |
| APP-TEMPLATE-INVENTORY-021            | DAT-11 · a product works out its stock state and its stock value from formulas                                                                                | ✅     |
| APP-TEMPLATE-INVENTORY-022            | DAT-06 · the template adds an Organic checkbox to products, ticked on the herbal teas                                                                         | ✅     |
| APP-TEMPLATE-INVENTORY-023            | DAT-13 · the template keeps a supplier portal access code in a write-only field, never shown back                                                             | ⏳     |
| APP-TEMPLATE-INVENTORY-024            | DAT-14 · the suppliers grid has a Website column whose Open website button opens the website of the supplier it is pressed on                                 | ✅     |
| APP-TEMPLATE-INVENTORY-025            | DAT-15 · a second product under an SKU already in use is refused                                                                                              | ✅     |
| APP-TEMPLATE-INVENTORY-026            | DAT-16 · the template indexes the movements on their date, the field every ledger view sorts on                                                               | ✅     |
| APP-TEMPLATE-INVENTORY-112            | DAT-17 · the template plans its stock counts with a first and a last day, each count after the one it waits on, so a count that runs late pushes the next one | ✅     |
| APP-TEMPLATE-INVENTORY-113            | DAT-02 · every supplier keeps the address of its website, entered in the sheet as a web address                                                               | ✅     |
| APP-TEMPLATE-INVENTORY-114            | DAT-03 · a tea keeps how long it brews as a duration, shown in its sheet in hours, minutes and seconds                                                        | ✅     |
| APP-TEMPLATE-INVENTORY-115            | DAT-04 · a product keeps the moment it was added, and a delivery the moment it arrived, read in London time                                                   | ✅     |
| APP-TEMPLATE-INVENTORY-116            | DAT-05 · a product names who added it and who changed it last                                                                                                 | ✅     |
| APP-TEMPLATE-INVENTORY-117            | DAT-08 · a tea may suit several occasions picked from a list, Breakfast, Afternoon, Evening or Iced                                                           | ✅     |
| APP-TEMPLATE-INVENTORY-DAT-REGRESSION | The tables and their fields hold what the template declares                                                                                                   | ✅     |

### Needs a capability

| Row    | Capability                                                    | Gap record |
| ------ | ------------------------------------------------------------- | ---------- |
| DAT-12 | A field holding a generated unique identifier for each record | unrecorded |

### Implementation References

- Template config: `src/templates/inventory/app.yaml`, `src/templates/inventory/config/tables/`
- E2E spec: `specs/templates/inventory/tables-and-fields.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-003: Views and finding records

**As a** stock team that works in saved views every day,
**I want to** see the same records as a table, a board, a calendar and a gallery, filtered, sorted, grouped, searched and summed the way my saved views do it,
**so that** I find the record I need as fast as I did before the move.

**Status**: `[x]` Complete

**Area**: `VEW` · **E2E Spec**: `specs/templates/inventory/views-and-finding-records.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-027            | VEW-01 · each grid numbers its records and keeps the SKU and the name in place when it scrolls sideways                                                  | ✅     |
| APP-TEMPLATE-INVENTORY-028            | VEW-02 · the product gallery shows a card per product with its name and category                                                                         | ✅     |
| APP-TEMPLATE-INVENTORY-029            | VEW-03 · the products board holds a column per category, and a card dragged from Herbal to Green tea changes its category                                | ✅     |
| APP-TEMPLATE-INVENTORY-030            | VEW-04 · the movement calendar shows the month, each movement on its date, and opens one in its sheet                                                    | ✅     |
| APP-TEMPLATE-INVENTORY-031            | VEW-06 · the Category filter above the products keeps the products of the category picked                                                                | ✅     |
| APP-TEMPLATE-INVENTORY-032            | VEW-07 · the suppliers open sorted by name, and Slowest to deliver first sorts them by lead time                                                         | ✅     |
| APP-TEMPLATE-INVENTORY-033            | VEW-08 · the products group by category and the movements by warehouse, each group with its count                                                        | ✅     |
| APP-TEMPLATE-INVENTORY-034            | VEW-09 · the products grid closes on a line counting the products and summing their units and their value                                                | ✅     |
| APP-TEMPLATE-INVENTORY-035            | VEW-10 · searching the suppliers keeps those that match, and says so when none does                                                                      | ✅     |
| APP-TEMPLATE-INVENTORY-036            | VEW-12 · a member finds the same saved views as the admin and can apply them but not change them                                                         | ✅     |
| APP-TEMPLATE-INVENTORY-037            | VEW-05 · the template adds an ordered date to deliveries and a Deliveries timeline page drawing each from its order to its arrival, a lane per warehouse | ✅     |
| APP-TEMPLATE-INVENTORY-038            | VEW-11 · the template colours each record of the ledger by its kind                                                                                      | ✅     |
| APP-TEMPLATE-INVENTORY-118            | VEW-01 · the reorder level is edited in place in the products grid, while a click on any other cell opens the product                                    | ✅     |
| APP-TEMPLATE-INVENTORY-VEW-REGRESSION | The views and the ways of finding records the template ships                                                                                             | ✅     |

### Implementation References

- Template config: `src/templates/inventory/config/pages/`, `src/templates/inventory/config/tables/`, `src/templates/inventory/library/block/`
- E2E spec: `specs/templates/inventory/views-and-finding-records.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-004: Records and editing

**As a** clerk who adds and corrects records all day,
**I want to** add, open, edit and delete records with every field in front of me, and paste and move through them as fast as in a spreadsheet,
**so that** the daily stock entry is no slower than it was.

**Status**: `[~]` Partial

**Area**: `REC` · **E2E Spec**: `specs/templates/inventory/records-and-editing.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                               | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-039            | REC-01 · New product adds a product from the sheet, and the admin deletes it                                                            | ✅     |
| APP-TEMPLATE-INVENTORY-040            | REC-03 · a product opens in a sheet showing every one of its fields and the movements linked to it                                      | ✅     |
| APP-TEMPLATE-INVENTORY-120            | REC-03 · a product sheet opened from the grid says where the product stands in it, and Previous and Next step to the products beside it | ✅     |
| APP-TEMPLATE-INVENTORY-041            | REC-02 · the template makes the products grid editable in place, so values pasted from a spreadsheet fill the records                   | ⏳     |
| APP-TEMPLATE-INVENTORY-042            | REC-04 · the template makes its grids editable in place, so the arrow keys move between cells and Enter edits one                       | ⏳     |
| APP-TEMPLATE-INVENTORY-REC-REGRESSION | Records are added, opened and deleted as the template wires them                                                                        | ✅     |

### Implementation References

- Template config: `src/templates/inventory/config/pages/products.yaml`, `src/templates/inventory/config/pages/_products-record.yaml`
- E2E spec: `specs/templates/inventory/records-and-editing.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-005: Forms and intake

**As a** loading bay that records what arrives,
**I want to** send each delivery through a short form that asks only what applies, fills itself from a shelf link and can be reopened to correct an entry,
**so that** the ledger is written at the door, without opening the tables.

**Status**: `[~]` Partial

**Area**: `FRM` · **E2E Spec**: `specs/templates/inventory/forms-and-intake.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                        | Status |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-043            | FRM-01 · the delivery form asks the six questions of a movement and refuses an answer without its quantity       | ✅     |
| APP-TEMPLATE-INVENTORY-044            | FRM-04 · the delivery form shows its own title and promise, and takes the clerk back to the ledger once sent     | ✅     |
| APP-TEMPLATE-INVENTORY-045            | FRM-02 · the template asks for the delivery note number only when the kind is Received                           | ✅     |
| APP-TEMPLATE-INVENTORY-046            | FRM-03 · the template lets a link prefill the delivery form, the product and the warehouse read from the address | ⏳     |
| APP-TEMPLATE-INVENTORY-047            | FRM-05 · the template adds a Stock count form that asks one question per page                                    | ✅     |
| APP-TEMPLATE-INVENTORY-048            | FRM-06 · the template adds Correct in a form to a movement sheet, opening the movement in a form on its answers  | ⏳     |
| APP-TEMPLATE-INVENTORY-FRM-REGRESSION | The delivery form asks, refuses and returns as the template wires it                                             | ✅     |

### Implementation References

- Template config: `src/templates/inventory/config/forms/record-delivery.yaml`
- E2E spec: `specs/templates/inventory/forms-and-intake.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-006: Automations

**As a** stock team whose workflows do the follow-up today,
**I want to** have the app act on its own when a record is added, changed or deleted, when an outside system calls, on a schedule or at the press of a button,
**so that** the routine of a wholesaler (stamping, routing, notifying the carrier, listing what to reorder) needs nobody to remember it.

**Status**: `[~]` Partial

**Area**: `AUT` · **E2E Spec**: `specs/templates/inventory/automations.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                         | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-049            | AUT-01 · the nightly reset is scheduled on its cron once the host allows the app to reseed itself                                                                                                                                 | ✅     |
| APP-TEMPLATE-INVENTORY-050            | AUT-15 · the console run history names the nightly reset by its label, for the admin to follow its runs                                                                                                                           | ✅     |
| APP-TEMPLATE-INVENTORY-051            | AUT-02 · the template adds an automation that, when a movement is recorded, stamps the product with the day of its last movement                                                                                                  | ✅     |
| APP-TEMPLATE-INVENTORY-052            | AUT-03 · the template adds an automation that, when a supplier is edited, writes the day it was last reviewed                                                                                                                     | ✅     |
| APP-TEMPLATE-INVENTORY-053            | AUT-04 · an automation watching the lead time of a supplier keeps the lead time it had before the change                                                                                                                          | ✅     |
| APP-TEMPLATE-INVENTORY-054            | AUT-05 · the template adds a corrections log and an automation that writes each deleted movement into it                                                                                                                          | ✅     |
| APP-TEMPLATE-INVENTORY-055            | AUT-06 · the stock-count webhook turns a count posted with the scanner token into an Adjustment movement, refuses a count without it, and answers 422 with the reason for an unknown SKU or a quantity that is not a whole number | ✅     |
| APP-TEMPLATE-INVENTORY-056            | AUT-07 · the template adds a Request a recount button to products that runs an automation flagging the product                                                                                                                    | ✅     |
| APP-TEMPLATE-INVENTORY-057            | AUT-09 · the template adds a reorder-list automation that lists the products under their level into a Reorder list record                                                                                                         | ✅     |
| APP-TEMPLATE-INVENTORY-058            | AUT-10 · the template routes each new dispatch to a checker, Sam for Leeds and Lena for Bristol                                                                                                                                   | ✅     |
| APP-TEMPLATE-INVENTORY-059            | AUT-11 · the template adds a batch code to deliveries, computed by a code step from the SKU and the date                                                                                                                          | ✅     |
| APP-TEMPLATE-INVENTORY-060            | AUT-12 · the template sends each dispatch to the carrier at COPPERLEAF_CARRIER_URL                                                                                                                                                | ✅     |
| APP-TEMPLATE-INVENTORY-061            | AUT-14 · the template adds an Upload a stock count page that reads a CSV file of counts into adjustments                                                                                                                          | ✅     |
| APP-TEMPLATE-INVENTORY-121            | AUT-12 · the reorder-list automation emails the list to STOCK_INBOX, counted in its subject and named line by line in its body                                                                                                    | ✅     |
| APP-TEMPLATE-INVENTORY-122            | AUT-10 · each line of an uploaded count sheet is looped over, a known SKU recorded as an Adjustment in the sheet warehouse, an unknown one set aside with its reason, and a sheet that cannot be read records nothing and says so | ✅     |
| APP-TEMPLATE-INVENTORY-125            | AUT-08 · the template adds an automation a message received through the mail relay starts, filing a supplier's delivery notice                                                                                                    | [ ]    |
| APP-TEMPLATE-INVENTORY-AUT-REGRESSION | The automation the template ships is scheduled and kept in the console                                                                                                                                                            | ✅     |

### Implementation References

- Template config: `src/templates/inventory/config/automations/`
- E2E spec: `specs/templates/inventory/automations.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-007: Pages and dashboards

**As a** team that works from pages and dashboards built over its tables,
**I want to** find the same pages here: a dashboard of figures and charts, lists that open a record in place, a form with the right controls, buttons that act, a sign-in of our own and our own colours,
**so that** the people who never open a table still have their screens.

**Status**: `[x]` Complete

**Area**: `APP` · **E2E Spec**: `specs/templates/inventory/pages-and-dashboards.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                 | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-062            | APP-01 · the Dashboard is the landing page, and a product it lists opens in the sheet on the Dashboard itself                                                                             | ✅     |
| APP-TEMPLATE-INVENTORY-063            | APP-02 · a link to a product opens it in the sheet over the products grid                                                                                                                 | ✅     |
| APP-TEMPLATE-INVENTORY-064            | APP-03 · the Dashboard is built from figure cards and named sections, and the sidebar names the app beside its icon                                                                       | ✅     |
| APP-TEMPLATE-INVENTORY-065            | APP-04 · the Dashboard lists the products to reorder and the six latest movements, read from the tables                                                                                   | ✅     |
| APP-TEMPLATE-INVENTORY-066            | APP-05 · the delivery form offers pickers for the product, the kind and the warehouse, a number, a date and a note                                                                        | ✅     |
| APP-TEMPLATE-INVENTORY-067            | APP-06 · the Dashboard charts the products with a bar for each category                                                                                                                   | ✅     |
| APP-TEMPLATE-INVENTORY-068            | APP-07 · New product opens an empty product in the sheet, and Sign out ends the session on the sign-in page                                                                               | ✅     |
| APP-TEMPLATE-INVENTORY-069            | APP-09 · the team signs in on the app sign-in page, and a stranger cannot make an account                                                                                                 | ✅     |
| APP-TEMPLATE-INVENTORY-070            | APP-13 · each page carries the tea company name and icon, the vendor badge one small link floating in the corner                                                                          | ✅     |
| APP-TEMPLATE-INVENTORY-071            | APP-14 · every page takes the tea green of the app design                                                                                                                                 | ✅     |
| APP-TEMPLATE-INVENTORY-072            | APP-08 · Sam, an admin, sees New product above the products, and Lena, a member, does not                                                                                                 | ✅     |
| APP-TEMPLATE-INVENTORY-073            | APP-10 · the sign-in page offers the team their company account, and the button sends a person to the company sign-on page                                                                | ✅     |
| APP-TEMPLATE-INVENTORY-074            | APP-11 · the template tells, in the scaffold notes, how to try a change on a preview copy before publishing it                                                                            | ✅     |
| APP-TEMPLATE-INVENTORY-075            | APP-12 · the template tells, in the scaffold notes, how to serve the app on its own domain with BASE_URL                                                                                  | ✅     |
| APP-TEMPLATE-INVENTORY-076            | APP-15 · the template adds a script to the Dashboard that says when its figures were read                                                                                                 | ✅     |
| APP-TEMPLATE-INVENTORY-119            | APP-08 · the Dashboard shows the reorder-list button and the stock value to Sam, an admin, and the sidebar the suppliers and the deleted movements, and Lena, a member, sees none of them | ✅     |
| APP-TEMPLATE-INVENTORY-123            | On a phone, the menu button opens the navigation with a Sign out a finger and a keyboard can press, which ends the session on the sign-in page                                            | ✅     |
| APP-TEMPLATE-INVENTORY-124            | On a desktop, Sign out stands at the foot of the sidebar, inside the sidebar itself                                                                                                       | ✅     |
| APP-TEMPLATE-INVENTORY-126            | APP-10 · with no Google credentials on the server, the sign-in page shows no Google button, and still offers the email form and the company account                                       | ✅     |
| APP-TEMPLATE-INVENTORY-APP-REGRESSION | The pages and the dashboard the template ships                                                                                                                                            | ✅     |

### Implementation References

- Template config: `src/templates/inventory/config/pages/`, `src/templates/inventory/config/design.yaml`, `src/templates/inventory/app.yaml`
- E2E spec: `specs/templates/inventory/pages-and-dashboards.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-008: Collaboration

**As a** team that works on the same records at the same time,
**I want to** see who changed what, see changes as they happen, discuss a record, be told when I am mentioned and invite a colleague,
**so that** the stock is kept by a team and not by whoever last saved.

**Status**: `[x]` Complete

**Area**: `COL` · **E2E Spec**: `specs/templates/inventory/collaboration.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                           | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-077            | COL-04 · a product keeps the history of its changes, shown in the Activity tab of its sheet                         | ✅     |
| APP-TEMPLATE-INVENTORY-078            | COL-01 · the template makes the products grid follow changes live and shows who else has the page open              | ✅     |
| APP-TEMPLATE-INVENTORY-079            | COL-02 · the template turns on comments on products, so the team discusses a product and mentions a colleague in it | ✅     |
| APP-TEMPLATE-INVENTORY-080            | COL-03 · the template notifies a person mentioned in a comment, in a bell in the sidebar and by email               | ✅     |
| APP-TEMPLATE-INVENTORY-081            | COL-05 · the template writes its own invitation email, sent when the admin invites a colleague                      | ✅     |
| APP-TEMPLATE-INVENTORY-COL-REGRESSION | The history the template keeps of each record                                                                       | ✅     |

### Implementation References

- Template config: `src/templates/inventory/config/pages/_products-record.yaml`, `src/templates/inventory/config/tables/`
- E2E spec: `specs/templates/inventory/collaboration.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-009: Access, roles and sharing

**As a** lead who decides who may do what,
**I want to** give the admin and the clerks different rights on each table, keep prices and some pages to the admins, share a catalogue by link and ask for a second factor at sign-in,
**so that** each person reaches exactly the stock data their job needs.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/inventory/access-roles-and-sharing.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                     | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-082            | ACC-01 · two roles: the admin adds and deletes a record, a member is answered 404 deleting one and the record stays                           | ✅     |
| APP-TEMPLATE-INVENTORY-083            | ACC-03 · each table sets its own rights: a member records a movement and edits a product, but cannot correct the movement or edit a warehouse | ✅     |
| APP-TEMPLATE-INVENTORY-084            | ACC-02 · the template declares a Loading bay group whose members may delete a movement, which other members may not                           | ✅     |
| APP-TEMPLATE-INVENTORY-085            | ACC-04 · the template keeps the unit price and the stock value from a member                                                                  | ✅     |
| APP-TEMPLATE-INVENTORY-086            | ACC-05 · the template keeps the Suppliers page to admins, a member answered 404                                                               | ✅     |
| APP-TEMPLATE-INVENTORY-087            | ACC-06 · the template adds a Catalogue page anyone with its link reads, naming the products and no stock figure                               | ✅     |
| APP-TEMPLATE-INVENTORY-088            | ACC-07 · the template offers two-factor sign-in, which a person turns on for their account                                                    | ✅     |
| APP-TEMPLATE-INVENTORY-ACC-REGRESSION | The roles and the rights per table the template declares                                                                                      | ✅     |

### Implementation References

- Template config: `src/templates/inventory/config/auth.yaml`, `src/templates/inventory/config/tables/`
- E2E spec: `specs/templates/inventory/access-roles-and-sharing.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-010: Administration

**As a** person who runs the app for the team,
**I want to** see the people and their roles, follow who changed what, know where the data lives, keep sign-up closed and the sign-in rules firm, and find in the scaffold how to run the rest,
**so that** I administer the app from one place.

**Status**: `[x]` Complete

**Area**: `ADM` · **E2E Spec**: `specs/templates/inventory/administration.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                             | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-089            | ADM-01 · the admin finds both people and their roles in the console, which a member cannot open                                                                                       | ✅     |
| APP-TEMPLATE-INVENTORY-090            | ADM-02 · sign-up is closed, and a password shorter than eight characters is refused                                                                                                   | ✅     |
| APP-TEMPLATE-INVENTORY-091            | ADM-04 · the activity log tells the admin who changed which product                                                                                                                   | ✅     |
| APP-TEMPLATE-INVENTORY-092            | ADM-05 · the records live in the database and directory the host chose, and the scaffold says how to choose them                                                                      | ✅     |
| APP-TEMPLATE-INVENTORY-093            | ADM-03 · the template declares single sign-on, so the sign-in page offers to sign in with a company account                                                                           | ✅     |
| APP-TEMPLATE-INVENTORY-094            | ADM-07 · the template tells, in the scaffold notes, that the product photos reach signed-in people only through links that expire                                                     | ✅     |
| APP-TEMPLATE-INVENTORY-095            | ADM-08 · the console carries the tea company name and its green                                                                                                                       | ✅     |
| APP-TEMPLATE-INVENTORY-096            | ADM-09 · the template tells, in the scaffold notes, how to read the size of the app with sovrium usage                                                                                | ✅     |
| APP-TEMPLATE-INVENTORY-111            | ADM-06 · the template masks the bank account numbers kept in a supplier's notes for Lena, a member, who reads only their last four characters, while Sam, the admin, reads them whole | ✅     |
| APP-TEMPLATE-INVENTORY-ADM-REGRESSION | The console and the rules an admin keeps an eye on                                                                                                                                    | ✅     |

### Implementation References

- Template config: `src/templates/inventory/config/auth.yaml`, `src/templates/inventory/template.yaml`
- E2E spec: `specs/templates/inventory/administration.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-011: Integrations and the API

**As a** team whose stock reaches its bookkeeping and its AI tools,
**I want to** read and write the records through an API, send each new movement to another tool and let an AI client read the tables,
**so that** the tools around the stock keep working after the move.

**Status**: `[x]` Complete

**Area**: `INT` · **E2E Spec**: `specs/templates/inventory/integrations-and-the-api.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                      | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-INVENTORY-097            | INT-01 · a signed-in person reads and writes the records of every table through the web API, which gives nothing to a stranger | ✅     |
| APP-TEMPLATE-INVENTORY-098            | INT-02 · the template sends each new movement to the address in COPPERLEAF_WEBHOOK_URL                                         | ✅     |
| APP-TEMPLATE-INVENTORY-099            | INT-03 · the template lists MCP_ENABLED in its scaffold .env.example and says how to turn the MCP server on                    | ✅     |
| APP-TEMPLATE-INVENTORY-INT-REGRESSION | The records reach other tools through the API                                                                                  | ✅     |

### Implementation References

- Template config: `src/templates/inventory/config/tables/`, `src/templates/inventory/template.yaml`
- E2E spec: `specs/templates/inventory/integrations-and-the-api.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-012: AI on the records

**As a** team that used the AI field and the AI steps of its workflows,
**I want to** have a field the AI writes, an automation that drafts with AI, and a choice of the AI provider, a local one included,
**so that** the AI help stays and runs where I decide.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/inventory/ai-on-the-records.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                    | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-INVENTORY-100           | AI-01 · the template adds a Tasting note field to products that the AI writes from the name and the category | ✅     |
| APP-TEMPLATE-INVENTORY-101           | AI-05 · the template drafts a reorder email with AI when a product falls under its reorder level             | ✅     |
| APP-TEMPLATE-INVENTORY-102           | AI-06 · the template tells, in the scaffold notes, how to choose the AI provider, a local one included       | ✅     |
| APP-TEMPLATE-INVENTORY-AI-REGRESSION | AI fills and drafts on the records the template keeps                                                        | ✅     |

### Implementation References

- Template config: `src/templates/inventory/config/tables/products.yaml`, `src/templates/inventory/template.yaml`
- E2E spec: `specs/templates/inventory/ai-on-the-records.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-013: Copies and starting points

**As a** team that starts new databases from templates,
**I want to** know how to start another app from this one and where the other starting points are,
**so that** the next app does not begin from an empty file.

**Status**: `[x]` Complete

**Area**: `BLD` · **E2E Spec**: `specs/templates/inventory/copies-and-starting-points.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                 | Status |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-103            | BLD-06 · the template tells, in the scaffold notes, how to start another app from this one and where the other starting points are listed | ✅     |
| APP-TEMPLATE-INVENTORY-BLD-REGRESSION | The scaffold says how to start another app from this one                                                                                  | ✅     |

### Implementation References

- Template config: `src/templates/inventory/template.yaml`
- E2E spec: `specs/templates/inventory/copies-and-starting-points.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)

---

## US-TEMPLATE-INVENTORY-014: Import, export and backup

**As a** team whose stock data must come in, go out and be kept safe,
**I want to** import spreadsheets and other bases, export a table, get a deleted record back, and move or snapshot the whole app,
**so that** my data is never locked in this app either.

**Status**: `[x]` Complete

**Area**: `OPS` · **E2E Spec**: `specs/templates/inventory/import-export-and-backup.spec.ts`

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                | Status |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-INVENTORY-104            | OPS-01 · a spreadsheet exported from another tool is imported into the scaffold as a table of its own                                                    | ✅     |
| APP-TEMPLATE-INVENTORY-105            | OPS-02 · Import CSV above the products adds the records of a CSV file                                                                                    | ✅     |
| APP-TEMPLATE-INVENTORY-106            | OPS-03 · Export CSV above the products downloads products.csv, a header and one line per product                                                         | ✅     |
| APP-TEMPLATE-INVENTORY-107            | OPS-04 · the template tells, in the scaffold notes, how to move the whole app to another server with sovrium backup and sovrium restore                  | ✅     |
| APP-TEMPLATE-INVENTORY-108            | OPS-05 · the template tells, in the scaffold notes, that sovrium import also brings data in from other tools, and where to read which sources and tokens | ✅     |
| APP-TEMPLATE-INVENTORY-109            | OPS-06 · the template adds a Trash page for movements, where a deleted movement is restored                                                              | ✅     |
| APP-TEMPLATE-INVENTORY-110            | OPS-07 · the template tells, in the scaffold notes, how to take a snapshot before a risky change and go back to it                                       | ✅     |
| APP-TEMPLATE-INVENTORY-OPS-REGRESSION | Records come in and go out as the template wires them                                                                                                    | ✅     |

### Implementation References

- Template config: `src/templates/inventory/library/block/products-toolbar.yaml`, `src/templates/inventory/template.yaml`
- E2E spec: `specs/templates/inventory/import-export-and-backup.spec.ts` (helpers in `specs/templates/inventory/copperleaf.ts`)
