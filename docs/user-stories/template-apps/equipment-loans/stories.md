# Equipment loans template — the Fieldnote Studios demo

> **Feature Area**: Templates - Equipment loans
> **Config**: `src/templates/equipment-loans/app.yaml` (+ `config/`, `library/`, `seed/`)
> **E2E Specs**: `specs/templates/equipment-loans/equipment-loans.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template equipment-loans` scaffolds an app to lend equipment, on your own server:
four linked tables for a production company's kit, a grid per table whose saved views each answer
one named question, a catalogue of the kit as cards, a loan board, a late-returns page, a "My
loans" page that shows each borrower their own, a signed-in form to request an item, two
automations that stamp a loan's dates, and an assistant that reads the tables. This file is its
behavioural contract: what a person who scaffolds the template, with or without its demo, must be
able to do, on which page, with which figures on the screen. Nothing here restates a pixel.

The demo is **Fieldnote Studios**, a fictional documentary production company lending its camera,
lens, audio and lighting kit to its crews. Marco Bellini (admin, the equipment manager) and Ana
Ruiz (member, a camera operator) work on four tables filled with 19 records; Jo Whitfield, at
Harbour Films, hires kit as a client. Every date in `seed/`
is relative to the day the seed runs, so `sovrium seed --today <day>` pins them; prices are in
euros.

What the template proves, and what it deliberately does not:

- It proves a loan register built from configuration: a database of linked tables with
  apps on top of it, a portal where each member sees their own records, an approval held by a
  role, a field that works itself out from other records, and a form feeding a table.
- It proves that a team leaving Zite lands somewhere: the template scaffolds without its demo, says
  on every page that it is empty, and takes a Zite database through `sovrium import --pages`.
- Hosting it yourself is the template's positioning, carried by its copy (`template.yaml`), not a
  behaviour any criterion asserts.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That
  a rollup counts, that a view filters on the signed-in user or that a form writes a row is proven
  by the platform's own stories; here it is proven that this template wires them where its
  storyline needs them.
- There is no app builder inside the template. An imported database's apps and workflows are reported by the import as not importable;
  the pages, automations and roles of this template stand in their place.

### Two kinds of story

- **US-TEMPLATE-EQUIPMENT-LOANS-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-EQUIPMENT-LOANS-002 to 013** go beyond the storyline, one story per area (`DAT` to `OPS`), one
  criterion per row. A row is one capability of its area: one the template does (level `a`) has a
  passing criterion asserting what it does; one the engine does but the template does not (level `b`)
  has a pending criterion (`test.fixme`) saying what the template must add; one the engine cannot do
  (level `c`) has no criterion and sits in the story's "Needs a capability" table. Each criterion
  starts with its row id. The rule is in
  [`../README.md`](../README.md#stories-by-area).

### The seeded accounts

| Account                           | Role   | Password                            |
| --------------------------------- | ------ | ----------------------------------- |
| `marco.bellini@fieldnote.example` | admin  | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `ana.ruiz@fieldnote.example`      | member | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `sol.haddad@fieldnote.example`    | member | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `jo@harbourfilms.example`         | client | `SOVRIUM_SEED_PASSWORD` (seed-time) |

The first administrator comes from `AUTH_ADMIN_*` and the demo accounts from `seed/users.yaml`.
Sign-up is open to outside productions: an account opened at `/sign-up` is a client's, which
reads the public hire catalogue and the loans it asked for itself, and no other table. The team
(admin and member) reads every table. A member requests and edits loans; only an admin moves a
loan's status (approves, returns, declines), changes who asked for it, deletes a loan, or adds,
edits or deletes an item of kit; the camera team also keeps the kit's condition. Jo Whitfield is
the producer at Harbour Films, a client.

### Figures the seed must produce

| Figure              | Value                                                                   |
| ------------------- | ----------------------------------------------------------------------- |
| Records             | 19: 3 locations, 4 crew, 6 items of kit, 6 loans                        |
| Out now             | 4 loans                                                                 |
| Late returns        | 2: Shotgun microphone (due two days ago), LED panel kit (due yesterday) |
| Requests to approve | 1: Mirrorless camera body B                                             |
| Returned            | 1 loan: the hire of Harbour Films                                       |
| Kit value           | €11,430 (the purchase prices, summed)                                   |
| Kit by category     | Camera 2 · Lens 1 · Audio 2 · Lighting 1                                |
| Availability        | Available 2 · Checked out 4; none in repair or retired                  |
| Ana's loans         | 1: 24–70 mm zoom lens (Out)                                             |
| Jo's hires          | 1: Mirrorless camera body B (fee €480), Returned                        |

---

## US-TEMPLATE-EQUIPMENT-LOANS-001: Equipment loans

The storyline: the Fieldnote Studios equipment loans demo, end to end. (The title is the template's
name so that this story keeps mapping to `specs/templates/equipment-loans/equipment-loans.spec.ts`.)

**As a** small team that lends equipment to its own people, looking at Sovrium to host its own
register,
**I want to** scaffold the template, seed it, sign in and see what is out, what is late and what
waits for approval, find each item's availability worked out from its loans, request an item with
a short form, have an admin approve and close the loan while its dates stamp themselves, let each
borrower see only their own loans, ask an assistant about the kit, then start the same app empty
and bring my own database into it,
**so that** I can tell, without writing any configuration first, whether my records and my way of
working survive the move.

**Status**: `[x]` Complete

### Storyline

1. **Overview** — the loans out now, the late returns, the requests to approve and the value of
   the kit; the request and the two late loans themselves; the kit by category.
2. **The kit** — the six items with their availability worked out from their loans and their
   condition; Available now keeps the two on the shelf; Grouped by category groups them; the
   catalogue shows a card per item, a card opening its record.
3. **The loans** — the late returns list the two loans out past their due date; the loan board
   holds a column per status; the loans grid opens on the open loans, and its views name the
   requests, the returns and all loans.
4. **Approval** — Ana cannot move a loan's status; Marco approves the request for the mirrorless
   camera body B, the loan is stamped out and the item reads Checked out; he marks it returned,
   the loan is stamped returned and the item is available again.
5. **My loans** — Ana sees her lens and nobody else's; Marco sees his loans and not hers.
6. **The request form** — Ana asks for the field recorder for herself; she lands on My loans with
   the request listed, waiting for approval, asked for by her.
7. **The assistant** — the Assistant page offers a chat about the kit.
8. **My data lands** — the same template scaffolded without its demo says each page is empty, and a
   Zite database imported with `--pages` shows up as pages of its own.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                       | Status |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-001        | The template validates and boots, its sign-in page names the app Fieldnote Studios, every working page sends an anonymous visitor to sign in, the request form is not shown to a stranger, and the records API lists nothing to them            | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-002        | Both seeded accounts, the admin and the member, sign in and land on the Overview, whose sidebar offers My loans, the assistant, each table's grid, the catalogue, the loan board, the late returns and the request form                         | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-003        | The Overview shows four figures read from the tables (4 out now, 2 late returns, 1 request to approve, €11,430 of kit), the request waiting, the two late loans and not the loans still in time, and the kit counted by category                | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-004        | Each item reads Available, Checked out, In repair or Retired from its loans and its condition; Available now keeps the two on the shelf, Grouped by category groups the six, and the catalogue shows a card per item that opens its record      | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-005        | The late returns list the two loans out past their due date, oldest first; the loan board holds the requests, the loans out and the returns in a column each; the loans grid opens on the five open loans and its views name the others         | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-006        | A member's attempt to move a loan to Out answers 404 and changes nothing; an admin's approval stamps the loan's Out on time and the item reads Checked out, and marking it Returned stamps its Returned on time and the item is available again | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-007        | My loans shows each signed-in reader the loans they asked for and nobody else's: Ana her lens, Marco his own loans and not hers                                                                                                                 | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-008        | A member who sends the request form at /forms/request-gear lands on My loans with the request listed, and the new loan is Requested, with her as the person who asked for it                                                                    | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-009        | The Assistant page, on a server with an AI provider, offers the kit assistant's chat, prompting to ask what is available, who has an item, or what is late                                                                                      | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-010        | Scaffolded with --no-demo, the template carries no seed, validates and boots, each grid and the late returns show their empty message, My loans says how to fill it, and the Overview reads zero and says what fills each list                  | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-011        | A Zite database fetched with sovrium import fetch and imported into the empty scaffold with --write --apply --pages shows a page per imported table listing its rows, a row opening in the drawer, beside the template's own pages              | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with a Zite database imported into it                                                                                                                         | ✅     |

### Needs a capability

None.

### Implementation Notes

- The spec boots `src/templates/equipment-loans/app.yaml` itself and seeds it with
  `sovrium seed src/templates/equipment-loans/app.yaml --today <the day the spec runs>` into a private data
  directory. The seed day is the real day because the late returns are filtered on the server's own
  `$today`.
- Every boot carries the E2E AI mock's environment, so the Assistant page renders its composer
  (template-apps README, "Spec conventions").
- Criteria that write (the approval and the return, the request form) put the seed back afterwards,
  because several criteria share one booted app.
- The approval criterion drives the loan's status through the records API, which is what the loan
  board's drag writes; dragging a card is a platform primitive proven by the platform's own
  stories.
- The import criterion uses the fake vendor server's Zite database (a customers and an orders
  table, three records each); no spec calls Zite. Apps and workflows of a Zite database are
  reported by the import, as `template.yaml`'s `migrate` notes say.

### Implementation References

- Template config: `src/templates/equipment-loans/app.yaml`, `src/templates/equipment-loans/config/`
- Toolbars: `src/templates/equipment-loans/library/block/`
- Seed: `src/templates/equipment-loans/seed/`, `seed/users.yaml` for the two accounts
- E2E spec: `specs/templates/equipment-loans/equipment-loans.spec.ts`

---

## US-TEMPLATE-EQUIPMENT-LOANS-002: Tables and fields

**As a** studio bringing its kit tables from the tool it keeps them in,
**I want to** keep every kind of field my tables hold today (text, prices, dates, choices, emails, files, people, linked records, lookups, rollups, formulas and numbers) in the template's four tables,
**so that** no column of my kit or loans data is left behind.

**Status**: `[x]` Complete

**Area**: `DAT` · **E2E Spec**: `specs/templates/equipment-loans/tables-and-fields.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-012            | DAT-01 · four linked tables, each grid led by the field that names its records                                                                                           | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-013            | DAT-02 · an item keeps its name as a line of text and its notes as long text                                                                                             | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-014            | DAT-03 · an item keeps its purchase price in euros                                                                                                                       | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-015            | DAT-04 · a loan keeps the day it is due back and the day it was asked for                                                                                                | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-016            | DAT-05 · an item has one category and one condition from their lists, a loan one status                                                                                  | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-017            | DAT-06 · a crew member keeps an email, and an item opens with a place to drop its photos                                                                                 | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-018            | DAT-07 · a loan names the person who asked for it, and a crew member the account they sign in with                                                                       | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-019            | DAT-08 · a loan links to its item and its crew member, and the item lists its loans back                                                                                 | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-020            | DAT-09 · an item counts its loans out and reads when it is due back, and a crew member counts the loans they took                                                        | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-021            | DAT-10 · an item works out its availability from its loans and its condition with a formula                                                                              | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-022            | DAT-11 · each loan numbers itself, each number its own                                                                                                                   | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-023            | DAT-12 · a loan added with no status starts Requested, asked for by whoever adds it                                                                                      | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-083            | DAT-02 · an item keeps formatted care notes, and the cinema camera sheet shows its handling steps as a list with Never in bold                                           | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-084            | DAT-03 · an item keeps its weight in kilograms to a tenth and its battery health as a percent, the field recorder reading 0.6 and 96 % in the grid                       | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-085            | DAT-05 · an item lists what comes with it, several choices from one list, the field recorder coming with batteries and cables                                            | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-086            | DAT-06 · a loan keeps whether it is insured off-site and how the item came back on a five-star rating, and an item its charge time, shown as 1:30 for the field recorder | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-DAT-REGRESSION | The tables and their fields hold what the template declares                                                                                                              | ✅     |

### Implementation References

- Template config: `src/templates/equipment-loans/app.yaml`, `src/templates/equipment-loans/config/tables/`
- E2E spec: `specs/templates/equipment-loans/tables-and-fields.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-003: Views and finding records

**As a** studio that looks up its kit all day,
**I want to** read each table as a numbered grid, switch between the saved views the team shares and search the kit,
**so that** I find the item I need as fast as before the move.

**Status**: `[x]` Complete

**Area**: `VEW` · **E2E Spec**: `specs/templates/equipment-loans/views-and-finding-records.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                         | Status |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-024            | VEW-01 · the equipment grid numbers its records and keeps the asset tag in place when it scrolls sideways                                                         | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-025            | VEW-02 · a member finds the saved views of the loans and applies them, with nothing to change them                                                                | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-026            | VEW-03 · searching the equipment keeps the items that match, and none when nothing does                                                                           | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-087            | VEW-01 · the loans grid is edited in place: Marco changes the note of the camera request in its cell and it is saved, and the due-back date is editable there too | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-VEW-REGRESSION | The views and the ways of finding records the template ships                                                                                                      | ✅     |

### Implementation References

- Template config: `src/templates/equipment-loans/config/pages/`, `src/templates/equipment-loans/config/tables/`, `src/templates/equipment-loans/library/block/`
- E2E spec: `specs/templates/equipment-loans/views-and-finding-records.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-004: Records and editing

**As a** manager who keeps the loans straight,
**I want to** delete what should go, duplicate a loan that repeats and drop a file of new kit straight on the grid,
**so that** the daily upkeep of the records takes as little time as it did.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/equipment-loans/records-and-editing.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                 | Status |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-027            | REC-02 · the admin deletes a loan, and a member is answered 404 deleting one and the loan stays                                           | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-028            | REC-01 · a loan duplicated from its row menu on the loans grid comes back as a new request for the same item and crew member, not yet out | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-029            | REC-03 · a CSV of new kit dropped in the Import CSV window above the equipment grid adds its items to the grid                            | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-REC-REGRESSION | Records are deleted as the template allows                                                                                                | ✅     |

### Implementation References

- Template config: `src/templates/equipment-loans/config/tables/loans.yaml`, `src/templates/equipment-loans/config/pages/_loans-record.yaml`
- E2E spec: `specs/templates/equipment-loans/records-and-editing.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-005: Forms and intake

**As a** crew that asks for kit through a form,
**I want to** request an item with a short form that refuses an incomplete request and keeps its answers safe,
**so that** every request reaches the equipment manager complete.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/equipment-loans/forms-and-intake.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                       | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-030            | FRM-01 · the request form asks for the item, the person, the date and a note, and refuses a request without its item            | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-031            | FRM-02 · the template tells, in the scaffold notes, how the request form answers are kept encrypted with SOVRIUM_ENCRYPTION_KEY | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-FRM-REGRESSION | The request form asks and refuses as the template wires it                                                                      | ✅     |

### Implementation References

- Template config: `src/templates/equipment-loans/config/forms/request-gear.yaml`
- E2E spec: `specs/templates/equipment-loans/forms-and-intake.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-006: Automations

**As a** studio whose workflows do the follow-up today,
**I want to** have the app stamp, email, react to a scanner and run a reminder only an admin may start, with every run kept,
**so that** the loans are followed without anybody remembering to do it.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/equipment-loans/automations.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                                               | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-032            | AUT-01 · approving a loan stamps the time it went out                                                                                                                                                                                                   | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-033            | AUT-02 · the nightly reset is scheduled on its cron once the host allows the app to reseed itself                                                                                                                                                       | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-034            | AUT-04 · a loan marked Returned is stamped with the time it came back, and only then                                                                                                                                                                    | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-035            | AUT-06 · each run of the approval stamp is kept in the run history, completed, under its label                                                                                                                                                          | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-036            | AUT-03 · the cage scanner posts an asset tag to the kit-scanned webhook with its token and the loan out on that item is marked Returned; without the token it answers 401, and a tag it cannot close a loan for answers 422 saying why, nothing changed | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-037            | AUT-05 · the template emails the crew member carrying an item when its loan is approved                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-038            | AUT-07 · the payment provider key is a secret: the stripe connection reads STRIPE_SECRET_KEY from the environment, the scaffold .env.example names it, and the console never shows its value                                                            | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-039            | AUT-08 · Remind late returns runs for an admin only, from the API or from its button on the late returns page, asked first, and reaches the late loans only; a member is answered 404 and has no button                                                 | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-094            | AUT-05 · approving an outside hire tells the production that asked: Jo gets a notification naming the item and its due date, her bell on My hires shows it, and the run completes without a crew member to email                                        | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-088            | AUT-06 · the scaffold notes name the command that tests Remind late returns as a chosen person, which refuses Ana and runs for Marco, the test run kept in the run history                                                                              | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-AUT-REGRESSION | The automations the template ships stamp the loans and keep their runs                                                                                                                                                                                  | ✅     |

### Implementation References

- Template config: `src/templates/equipment-loans/config/automations/`
- E2E spec: `specs/templates/equipment-loans/automations.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-007: Pages and portals

**As a** studio with screens of its own for its crew and its clients,
**I want to** find those pages here: an overview that opens a record in place, a portal of my own loans, our own sign-in, colours and link previews, and the pages a public catalogue, a phone or a printed slip need,
**so that** the people who never open a table still have their screens.

**Status**: `[~]` Partial

**Area**: `APP` · **E2E Spec**: `specs/templates/equipment-loans/pages-and-portals.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                                                                               | Status |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-040            | APP-01 · the Overview is the landing page, and a request it lists opens in the sheet on the Overview itself                                                                                                                                                                             | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-041            | APP-02 · My loans, the Assistant and the kit pages share one sign-in and one design                                                                                                                                                                                                     | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-042            | APP-03 · every page of the app is for the team, a stranger sent to sign in                                                                                                                                                                                                              | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-043            | APP-05 · the sign-in page is the studio own, named and titled for it, and signs the crew in                                                                                                                                                                                             | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-044            | APP-07 · every page takes the blue of the studio design                                                                                                                                                                                                                                 | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-045            | APP-08 · a link to the app previews with its own title, description and icon                                                                                                                                                                                                            | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-046            | APP-09 · the app carries no Built with Sovrium link, on the equipment grid or the sign-in page                                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-047            | APP-04 · a stranger reads the Hire catalogue at /hire with its day rates, opens an account herself as a client, and lands on a page she can read that shows her none of the crew loans; signed in, the catalogue offers a client My hires and the team Open the app, each with Sign out | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-048            | APP-06 · the template tells, in the scaffold notes, how to serve the app on its own domain with BASE_URL                                                                                                                                                                                | ⏳     |
| APP-TEMPLATE-EQUIPMENT-LOANS-049            | APP-10 · the template writes its own invitation email, in the studio name                                                                                                                                                                                                               | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-050            | APP-11 · the scaffold notes say how to show the Hire catalogue on the studio website with SOVRIUM_FRAME_ANCESTORS, and with it set /hire lets that site frame it                                                                                                                        | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-051            | APP-12 · the template lets the crew add the app to a phone home screen, under the studio name                                                                                                                                                                                           | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-052            | APP-13 · a visit to the catalogue is counted, and the admin reads it among the pages visited while a member is answered 404                                                                                                                                                             | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-053            | APP-15 · Print loan slip at the foot of a loan sheet lays the loan out on a page and files it with the loan as loan-<number>.pdf                                                                                                                                                        | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-054            | APP-16 · the item sheet shows a QR code of the item link, named for its asset tag, for the sticker on its case                                                                                                                                                                          | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-APP-REGRESSION | The pages of the app the template ships                                                                                                                                                                                                                                                 | ✅     |

### Needs a capability

| Row    | Capability                                                             | Gap record |
| ------ | ---------------------------------------------------------------------- | ---------- |
| APP-14 | Seeing the pages as a given person sees them, before handing them over | unrecorded |

### Implementation References

- Template config: `src/templates/equipment-loans/config/pages/`, `src/templates/equipment-loans/config/design.yaml`, `src/templates/equipment-loans/app.yaml`
- E2E spec: `specs/templates/equipment-loans/pages-and-portals.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-008: Access, roles and sharing

**As a** manager who decides who may do what with the kit,
**I want to** give the admin and the crew different rights on each table, show each person their own loans, group the crew into teams and let outside clients and company accounts in,
**so that** each person reaches exactly what their job needs.

**Status**: `[~]` Partial

**Area**: `ACC` · **E2E Spec**: `specs/templates/equipment-loans/access-roles-and-sharing.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                                                                                                  | Status |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-055            | ACC-01 · two roles: a member edits her request but cannot approve it, the admin can                                                                                                                                                                                                                        | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-056            | ACC-02 · each table sets its own rights: a member asks for a loan but cannot change the kit or add a crew member                                                                                                                                                                                           | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-057            | ACC-03 · the My loans view gives each reader the loans they asked for, and no other                                                                                                                                                                                                                        | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-058            | ACC-04 · the Camera team group lets the crew in it log the condition of the kit: Sol, once Marco puts him in it, changes the cinema camera condition and Ana, outside it, is answered 404                                                                                                                  | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-059            | ACC-06 · the crew record linked to each account keeps the person team, and My loans shows Ana her own: Documentary                                                                                                                                                                                         | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-060            | ACC-08 · the producer at Harbour Films has a client account of her own, and signed in she lands on My hires listing what her production has hired                                                                                                                                                          | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-061            | ACC-09 · with PARTNER_SAML_CERT set, outside productions sign in through their own identity provider: the partners metadata answers and the sign-in page offers Sign in with your production account                                                                                                       | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-082            | ACC-07 · the template requires every admin to enrol a second factor: until she does, the API answers her 404 and every page sends her to /security                                                                                                                                                         | ⏳     |
| APP-TEMPLATE-EQUIPMENT-LOANS-089            | ACC-01 · three roles: the admin and a member land on the Overview, the Harbour Films client on My hires, and the client is answered 404 on the Overview                                                                                                                                                    | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-090            | ACC-03 · a row rule gives a client only the loans she asked for, without the crew fields: Jo reads her hire, asks for a hire of an item for hire but cannot approve, price, change or delete it, cannot ask for an item kept for the crew, and is answered 404 on Ana loans and on another production hire | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-091            | ACC-02 · a client reads only the three items the studio hires out, with the catalogue fields and what their availability is worked out from, none the cage keeps, and changes, adds or deletes none                                                                                                        | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-092            | ACC-02 · a client reaches no crew and no location: the two tables answer her 404 on a list, a read by id and every write                                                                                                                                                                                   | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-093            | ACC-02 · the kit assistant is for the team: a member is offered it, and a client is answered as if it did not exist                                                                                                                                                                                        | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-ACC-REGRESSION | The roles, the rights per table and the visibility rule the template declares                                                                                                                                                                                                                              | ✅     |

### Implementation References

- Template config: `src/templates/equipment-loans/config/auth.yaml`, `src/templates/equipment-loans/config/tables/loans.yaml`
- E2E spec: `specs/templates/equipment-loans/access-roles-and-sharing.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-009: Administration

**As a** person who runs the app for the studio,
**I want to** follow who changed what, know where the data lives, sign the crew in with the company account and find in the scaffold how to keep the AI and the files in check,
**so that** I administer the app without a second tool.

**Status**: `[~]` Partial

**Area**: `ADM` · **E2E Spec**: `specs/templates/equipment-loans/administration.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                               | Status |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-062            | ADM-02 · the activity log tells the admin who changed which loan, and how                                                               | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-063            | ADM-04 · the records live in the database and directory the host chose, and the scaffold says how to choose them                        | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-064            | ADM-01 · with SSO_SAML_CERT set, the studio provider metadata answers and the sign-in page offers Sign in with your studio account      | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-065            | ADM-03 · each person has a monthly allowance on the kit assistant, larger for an admin, which she reads with when it resets             | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-066            | ADM-05 · the template tells, in the scaffold notes, how to keep the kit assistant on a local model, sending nothing to train a provider | ⏳     |
| APP-TEMPLATE-EQUIPMENT-LOANS-067            | ADM-06 · the item photos are kept in a bucket of their own, which the admin finds among the stored files and a member cannot open       | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-ADM-REGRESSION | The activity log and the place the data lives                                                                                           | ✅     |

### Implementation References

- Template config: `src/templates/equipment-loans/config/auth.yaml`, `src/templates/equipment-loans/template.yaml`
- E2E spec: `specs/templates/equipment-loans/administration.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-010: Integrations and the API

**As a** studio whose kit data reaches its scheduling, AI and payment tools,
**I want to** read and write the records through an API, send each loan change out, let an AI client read the tables and take a hire fee through a payment provider,
**so that** the tools around the kit keep working after the move.

**Status**: `[x]` Complete

**Area**: `INT` · **E2E Spec**: `specs/templates/equipment-loans/integrations-and-the-api.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                      | Status |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-068            | INT-01 · a signed-in person reads and writes the records of every table through the web API, which gives nothing to a stranger                                                                 | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-069            | INT-02 · each change of a loan is sent to the studio chat at the address in STUDIO_CHAT_WEBHOOK_URL                                                                                            | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-070            | INT-03 · with MCP_ENABLED, the MCP endpoint asks an AI client for a key and, with Marco key, lists the loans among its tools; the scaffold .env.example names the switch                       | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-071            | INT-06 · Send payment link, an admin action in an outside hire row menu on the loans grid, asks Stripe for a checkout session of its hire fee and says so; a member menu offers no such action | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-095            | INT-06 · with no STRIPE_SECRET_KEY, Send payment link in the hire row menu says that no link was made and that an admin sets the key, and never that a link was made                           | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-INT-REGRESSION | The records reach other tools through the API                                                                                                                                                  | ✅     |

### Implementation References

- Template config: `src/templates/equipment-loans/config/tables/`, `src/templates/equipment-loans/config/automations/loan-to-chat.yaml`, `src/templates/equipment-loans/template.yaml`
- INT-02 goes out through the `loan-to-chat` record automation, an `http` step posting the loan's number, status, due date and note to `STUDIO_CHAT_WEBHOOK_URL` when it is set: a table `webhooks` entry takes only a full http(s) address, so it cannot read one from the environment
- E2E spec: `specs/templates/equipment-loans/integrations-and-the-api.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-011: AI on the records

**As a** studio that leans on AI fields and an assistant,
**I want to** keep an assistant that works on the records, a field the AI writes and a choice of the model,
**so that** the AI help stays and runs where I decide.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/equipment-loans/ai-on-the-records.spec.ts`

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                    | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-072           | AI-06 · the Assistant page offers the kit assistant, an agent that reads and writes the studio records       | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-073           | AI-04 · the template adds a Hire listing field to equipment that the AI writes for each new item             | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-074           | AI-05 · the template tells, in the scaffold notes, how to give the kit assistant another model with AI_MODEL | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-AI-REGRESSION | The AI the template ships beside the records                                                                 | ✅     |

### Implementation References

- Template config: `src/templates/equipment-loans/config/agents/kit-assistant.yaml`, `src/templates/equipment-loans/config/pages/assistant.yaml`
- E2E spec: `specs/templates/equipment-loans/ai-on-the-records.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-012: Copies and starting points

**As a** studio that restores old versions and installs solutions,
**I want to** know how to go back to an earlier version of the app and how to start another app from this one,
**so that** a change can be undone and the next app does not begin from an empty file.

**Status**: `[ ]` Not Started

**Area**: `BLD` · **E2E Spec**: `specs/templates/equipment-loans/copies-and-starting-points.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                 | Status |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-075            | BLD-04 · the template tells, in the scaffold notes, how to go back to an earlier version of the app configuration                         | ⏳     |
| APP-TEMPLATE-EQUIPMENT-LOANS-076            | BLD-05 · the template tells, in the scaffold notes, how to start another app from this one and where the other starting points are listed | ⏳     |
| APP-TEMPLATE-EQUIPMENT-LOANS-BLD-REGRESSION | The scaffold says how to go back and how to start again                                                                                   | ⏳     |

### Implementation References

- Template config: `src/templates/equipment-loans/template.yaml`
- E2E spec: `specs/templates/equipment-loans/copies-and-starting-points.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)

---

## US-TEMPLATE-EQUIPMENT-LOANS-013: Import, export and backup

**As a** studio whose data must come in, go out and be kept safe,
**I want to** import spreadsheets and other tools, export the kit, back the app up and move it,
**so that** my data is never locked in this app either.

**Status**: `[~]` Partial

**Area**: `OPS` · **E2E Spec**: `specs/templates/equipment-loans/import-export-and-backup.spec.ts`

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                               | Status |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-EQUIPMENT-LOANS-077            | OPS-01 · a spreadsheet exported from another tool is imported into the scaffold as a table of its own                                   | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-078            | OPS-02 · Export CSV above the equipment downloads equipment.csv, a header and one line per item                                         | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-079            | OPS-03 · the template tells, in the scaffold notes, how to move the whole app to another server with sovrium backup and sovrium restore | ⏳     |
| APP-TEMPLATE-EQUIPMENT-LOANS-080            | OPS-04 · the template tells, in the scaffold notes, how to keep a nightly backup and go back to it                                      | ⏳     |
| APP-TEMPLATE-EQUIPMENT-LOANS-081            | OPS-05 · the template tells, in the scaffold notes, how to bring tables in from Airtable, Notion and Google Sheets                      | ⏳     |
| APP-TEMPLATE-EQUIPMENT-LOANS-096            | OPS-01 · a file brought in with sovrium import and its page is listed under All tables in the sidebar, and one press opens its records  | ✅     |
| APP-TEMPLATE-EQUIPMENT-LOANS-OPS-REGRESSION | Records come in and go out as the template wires them                                                                                   | ✅     |

### Implementation References

- Template config: `src/templates/equipment-loans/library/block/equipment-toolbar.yaml`, `src/templates/equipment-loans/config/pages/_shell.yaml`, `src/templates/equipment-loans/template.yaml`
- E2E spec: `specs/templates/equipment-loans/import-export-and-backup.spec.ts` (helpers in `specs/templates/equipment-loans/fieldnote.ts`)
