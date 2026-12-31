# Projects template — the Larkspur Labs demo

> **Feature Area**: Templates - Projects
> **Config**: `src/templates/projects/app.yaml` (+ `config/`, `library/`, `seed/`)
> **E2E Specs**: `specs/templates/projects/projects.spec.ts` (the storyline) and one spec file per area story

---

## Overview

`sovrium init --template projects` scaffolds the projects, tasks and notes of a small team, on its
own server: a wiki of nested pages in the sidebar, three linked tables (projects, tasks, meeting
notes) each with a page per way of looking at it (a table, a timeline, a board, a gallery, a
calendar), a drawer that opens a record with its body text and the records that link to it, a My
tasks board for the person signed in, a search palette, and a page that explains how to let an AI
assistant read the workspace over MCP. This file is its behavioural contract: what a person who
scaffolds the template, with or without its demo, must be able to do, on which page, with which
figures on the screen. Nothing here restates a pixel.

The demo is **Larkspur Labs**, a fictional twelve-person product team. Ama Owusu (admin) and Leo
Marchetti (member) work on four projects, six tasks and six meeting notes. Every date in
`seed/` is relative to the day the seed runs, so `sovrium seed --today <day>` pins them.

What the template proves, and what it deliberately does not:

- It proves one workspace built from configuration: pages nested in a sidebar and
  built from headings, callouts, toggles and links; databases looked at as a table, a board, a
  timeline, a calendar or a gallery; a record that opens beside the list with what links to it; a
  figure worked out from linked records; a view that shows each person their own.
- It proves that a team leaving Notion lands somewhere: the template scaffolds without its demo,
  says on every table that it is empty, and takes a Notion database through `sovrium import` and a
  Notion HTML export of its pages through `sovrium import <zip>`.
- Each criterion asserts the template's CONFIGURATION, never a platform primitive on its own. That
  a `count` field counts, that a formula reads it, or that a sheet lists the records linking to it
  is proven by the platform's own stories; here it is proven that this template wires them where
  its storyline needs them.
- There is no editing of a page in place and no table dropped inside one. A wiki page is a file under `config/pages/`; the records are edited in
  their drawer; an assistant the team already uses reads the tables over MCP.

### Two kinds of story

- **US-TEMPLATE-PROJECTS-001** is the storyline: one walk through the demo, end to end.
- **US-TEMPLATE-PROJECTS-002 to 014** go beyond the storyline, one story per area (`DAT` to `OPS`),
  one criterion per row. A row is one capability of its area: one the template does (level `a`) has
  a criterion asserting what it does; one the engine does but the template does not (level `b`) has
  a pending criterion (`test.fixme`) saying what the template must add; one the engine cannot do
  (level `c`) has no criterion and sits in the story's "Needs a capability" table, and the native
  apps (`MOB`) in "Areas with no criterion" at the end. Each criterion starts with its row id. The rule is in
  [`../README.md`](../README.md#stories-by-area). The rows Sovrium rules out by
  product design (level `d`, DEC-1324) get no criterion.

### The seeded accounts

| Account                             | Role             | Password                            |
| ----------------------------------- | ---------------- | ----------------------------------- |
| `ama.owusu@larkspur.example`        | admin            | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `leo.marchetti@larkspur.example`    | member           | `SOVRIUM_SEED_PASSWORD` (seed-time) |
| `noor.haddad@studio-haddad.example` | viewer (a guest) | `SOVRIUM_SEED_PASSWORD` (seed-time) |

Sign-up is closed, except to an address at `larkspur.example`, which joins as a member (ADM-05); the
first administrator comes from `AUTH_ADMIN_*` and the demo accounts from `seed/users.yaml`. A member
creates and edits projects, tasks and meeting notes; only an admin deletes one, and a member who
tries is answered 404. Noor, a freelance illustrator, is a guest: she reads, and must turn two-step
sign-in on before anything else (ADM-09). The Design and Engineering groups start empty; an admin
puts people in them from the console (ACC-03). Two teams are seeded: Design, which Ama and
Leo belong to, and Engineering, Ama's alone; Noor belongs to neither (ACC-04).

### Figures the seed must produce

| Figure               | Value                                                                 |
| -------------------- | --------------------------------------------------------------------- |
| Records              | 16: 4 projects, 6 tasks, 6 meeting notes                              |
| Projects by status   | In progress 1 · Planning 1 · Paused 1 · Done 1                        |
| Projects in progress | 2 on Home: Website refresh, Customer onboarding emails                |
| Website refresh      | 4 tasks, 1 done: progress 25; with Draft homepage copy done, 2 and 50 |
| Leo's tasks          | 4: To do 2 · In progress 1 (Draft homepage copy) · Done 1             |
| Ama's tasks          | 2, Rewrite the pricing table among them                               |
| Search "pricing"     | Website refresh (its brief) and Rewrite the pricing table             |

---

## US-TEMPLATE-PROJECTS-001: Projects

The storyline: the Larkspur Labs team workspace demo, end to end. (The title is the template's
name so that this story keeps mapping to `specs/templates/projects/projects.spec.ts`.)

**As a** small team that keeps its handbook, projects and meeting notes in a tool it does not
host, looking at Sovrium to host its own,
**I want to** scaffold the template, seed it, sign in, follow the wiki's page tree, open a project
with its tasks, watch its progress move when a task is done, see my own tasks on a board of my
own, find a record by a word, learn how to let my assistant read the workspace, then start the
same app empty and bring my own Notion database and pages into it,
**so that** I can tell, without writing any configuration first, whether my pages and records and
my way of working survive the move.

**Status**: `[~]` Partial

### Storyline

1. **Home** — a word of welcome, four places to start, my open tasks, the next meetings and the
   projects in progress, each read from the tables.
2. **The wiki** — Onboarding with its callout, its Day by day toggle and its outline; Tools we use
   nested under it in the sidebar; the team rituals, the decision log and the glossary.
3. **A project** — Website refresh opens in a drawer with its brief and, under Linked from, its
   four tasks; its progress reads 25.
4. **Work moves** — Leo moves Draft homepage copy to Done; the project reads 50.
5. **My tasks** — Leo's board holds his four tasks by status and none of Ama's; Ama's holds hers.
6. **Search** — Control or Command and K, "pricing": the project whose brief names it and the task
   named for it.
7. **Roles** — a member creates and edits but cannot delete; an admin deletes.
8. **Connect your AI** — how to turn the MCP server on, where to create a key, and the client
   configuration pointing at this server.
9. **My data lands** — the same template scaffolded without its demo says each table is empty, a
   Notion database imported under a prefix shows up as a page of its own, and the pages of a Notion
   HTML export render as pages.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                                 | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-001        | The template validates and boots, its sign-in page names Larkspur Labs, every working page sends an anonymous visitor to sign in, and the records API lists nothing to them                                                                                                                               | ✅     |
| APP-TEMPLATE-PROJECTS-002        | Both seeded accounts, the admin and the member, sign in and land on Home, whose sidebar holds the wiki tree and a group per table, and whose lists show the two projects in progress and the next meetings                                                                                                | ✅     |
| APP-TEMPLATE-PROJECTS-003        | Onboarding shows its callout and opens its Day by day toggle, Tools we use is reached from the sidebar under Onboarding and marked current, and the rituals, decisions and glossary pages answer under /wiki                                                                                              | ✅     |
| APP-TEMPLATE-PROJECTS-004        | Website refresh, opened from the projects table, shows its brief in the drawer and lists its four tasks under Linked from; its progress reads 25                                                                                                                                                          | ✅     |
| APP-TEMPLATE-PROJECTS-005        | When a member moves Draft homepage copy to Done, Website refresh reads two tasks done and a progress of 50, in the API and in the projects table, and the task sits in the Done column of My tasks                                                                                                        | ✅     |
| APP-TEMPLATE-PROJECTS-006        | My tasks shows each signed-in reader their own tasks by status and nobody else's: Leo his four, Ama hers; Home lists Leo's open tasks only                                                                                                                                                                | ✅     |
| APP-TEMPLATE-PROJECTS-007        | The search palette, opened from the sidebar, offers Website refresh and Rewrite the pricing table for "pricing", and nothing of them for a word no record holds                                                                                                                                           | ✅     |
| APP-TEMPLATE-PROJECTS-008        | A member's delete of a task, a project or a meeting note answers 404 and changes nothing; a member creates and edits a task, and an admin deletes it                                                                                                                                                      | ✅     |
| APP-TEMPLATE-PROJECTS-009        | Connect your AI gives the three steps: the MCP server switched on through the environment, the API keys page of the admin console, and a client configuration pointing at this server's /mcp with the key header                                                                                          | ✅     |
| APP-TEMPLATE-PROJECTS-010        | Scaffolded with --no-demo, the template carries no seed, validates and boots, each table shows its empty message, Home says what fills each list, and the wiki is there                                                                                                                                   | ✅     |
| APP-TEMPLATE-PROJECTS-011        | A Notion database fetched with sovrium import fetch and imported with --prefix notion_ --write --apply --pages, then a Notion HTML export imported with --write, land in the empty scaffold: a page lists the fetched rows, an imported page renders, and the template's own projects table stays its own | ✅     |
| APP-TEMPLATE-PROJECTS-012        | sovrium init --from notion:<databaseId> lands a database named like a template table (Projects) beside it, under a name of its own, with its records and its page                                                                                                                                         | ⏳     |
| APP-TEMPLATE-PROJECTS-013        | A member creates their own API key from Connect your AI, shown once, without the admin console                                                                                                                                                                                                            | ⏳     |
| APP-TEMPLATE-PROJECTS-REGRESSION | The storyline runs end to end on one seeded app, then on the empty scaffold, then with a Notion database and a Notion export imported into it                                                                                                                                                             | ✅     |

### Needs a capability

These rows are what the template cannot do yet because the platform cannot. The template uses the
closest shipped equivalent meanwhile, and its spec holds the wanted behaviour as a `test.fixme()`
criterion.

| Gap                                                                                                                                                                                                                            | What the template does meanwhile                                                                                                                      | Capability needed                                                                                                      | Criterion                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `sovrium init --from notion:<id>` stops when a source database is named like a template table (Projects): it takes no `--prefix` and picks none, so it scaffolds the template and exits 1 without the data (DEC-1285)          | The `migrate` notes say `init --from` refuses such a database and give the `import fetch` and `import --prefix notion_ --write --apply --pages` steps | `init --from` lands a colliding source table under a name of its own, with its records and its page                    | APP-TEMPLATE-PROJECTS-012 |
| A member has no page to create their own API key: `/_admin/api-keys` answers 404 to a member (the console is admin-only), though the key endpoint answers 200 for them, and no app component manages one's own keys (DEC-1286) | Connect your AI tells an admin to create a key under API keys in the admin console; a member asks an admin                                            | A component an app page carries that lets the signed-in person create (shown once), list and revoke their own API keys | APP-TEMPLATE-PROJECTS-013 |

### Implementation Notes

- The spec boots `src/templates/projects/app.yaml` itself and seeds it with
  `sovrium seed src/templates/projects/app.yaml --today <the day the spec runs>` into a private data
  directory. The seed day is the real day because Home's next meetings are filtered on the
  server's own `$today`.
- Criteria that write (the task moved to Done, the task created and deleted) put the seed back
  afterwards, because several criteria share one booted app.
- The progress criterion moves the task through the records API as the member, which is what the
  My tasks board's drag writes; dragging a card is a platform primitive proven by the platform's
  own stories.
- A search result for a record names it but opens nothing: the template has no record detail page
  for the palette to link to, and its records open in drawers. The search criterion therefore
  asserts what is found, not where it leads.
- The import criterion uses the fake vendor server's Notion database (three projects, a 2025
  archive, 27 clients) under `--prefix notion_`, because that database is named Projects like the
  template's own table, and the pinned Notion HTML export packed as the ZIP Notion writes. No spec
  calls Notion.

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- Toolbars: `src/templates/projects/library/block/`
- Seed: `src/templates/projects/seed/`, `seed/users.yaml` for the two accounts
- E2E spec: `specs/templates/projects/projects.spec.ts`

---

## US-TEMPLATE-PROJECTS-002: Databases and their properties

**As a** small product team moving its tables to a server of its own,
**I want to** keep my projects, tasks and meeting notes as databases whose items are pages, with text, numbers, dates, people, choices, relations, rollups, formulas and IDs as properties, and the checkboxes, files, places, sub-items and sprints I use,
**so that** no property of my workspace is left behind or flattened into text.

**Status**: `[x]` Complete

**Area**: `DAT` · **E2E Spec**: `specs/templates/projects/databases-and-their-properties.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                        | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-PROJECTS-014            | DAT-01 · a project opens as a page, its properties at the top and its brief below                                                                | ✅     |
| APP-TEMPLATE-PROJECTS-015            | DAT-02 · a project has a name and a task a title and notes, kept as text                                                                         | ✅     |
| APP-TEMPLATE-PROJECTS-016            | DAT-03 · the progress of a project reads as a percentage, 25% for Website refresh                                                                | ✅     |
| APP-TEMPLATE-PROJECTS-017            | DAT-04 · a project keeps a start, an end and the time it was created                                                                             | ✅     |
| APP-TEMPLATE-PROJECTS-018            | DAT-05 · a project has an owner, a task an assignee, and a meeting note who wrote it                                                             | ✅     |
| APP-TEMPLATE-PROJECTS-019            | DAT-06 · a project and a task each have a status and a priority chosen from a list                                                               | ✅     |
| APP-TEMPLATE-PROJECTS-020            | DAT-09 · a project relates to its tasks, counting them and those done, and each task names its project                                           | ✅     |
| APP-TEMPLATE-PROJECTS-021            | DAT-10 · the progress of every project is computed from its tasks by a formula                                                                   | ✅     |
| APP-TEMPLATE-PROJECTS-022            | DAT-11 · each task gets an ID of its own, numbered from one                                                                                      | ✅     |
| APP-TEMPLATE-PROJECTS-023            | DAT-14 · the tasks database is shown in several places: its table, its board, a person own tasks and a calendar                                  | ✅     |
| APP-TEMPLATE-PROJECTS-024            | DAT-07 · the tasks table shows a Blocked checkbox, ticked on the beta recruiting, and a tick is kept                                             | ✅     |
| APP-TEMPLATE-PROJECTS-025            | DAT-08 · a file added to a project from its drawer is listed there and kept on the project                                                       | ✅     |
| APP-TEMPLATE-PROJECTS-026            | DAT-12 · a meeting note keeps the place it was held, and /meetings/map pins it by name                                                           | ✅     |
| APP-TEMPLATE-PROJECTS-027            | DAT-13 · a task has sub-tasks, listed in its drawer, and a task waits on another through blocked-by                                              | ✅     |
| APP-TEMPLATE-PROJECTS-028            | DAT-15 · the nightly rollover moves an ended sprint unfinished task into the current sprint, and the sprint board shows it there                 | ✅     |
| APP-TEMPLATE-PROJECTS-112            | DAT-02 · a project links to its design file and its stakeholder address, and a meeting note shows its dial-in number                             | ✅     |
| APP-TEMPLATE-PROJECTS-113            | DAT-03 · a project budget reads in euros, its progress in percent, and a task estimate as a plain number of hours                                | ✅     |
| APP-TEMPLATE-PROJECTS-114            | DAT-04 · a task keeps the time it was last edited, moved forward by an edit and shown as a column                                                | ✅     |
| APP-TEMPLATE-PROJECTS-115            | DAT-05 · a task names the person who edited it last                                                                                              | ✅     |
| APP-TEMPLATE-PROJECTS-116            | DAT-06 · a task carries several tags and a status of the status kind                                                                             | ✅     |
| APP-TEMPLATE-PROJECTS-117            | DAT-11 · each task shows an ID made of its number behind the LRK- prefix, LRK-007 for the seventh                                                | ✅     |
| APP-TEMPLATE-PROJECTS-128            | DAT-05 · a person renames a meeting note in its sheet and saves it: the title is saved, its attendees are kept, and, opened again, it names them | ✅     |
| APP-TEMPLATE-PROJECTS-DAT-REGRESSION | The databases and their properties hold what the template declares                                                                               | ✅     |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/databases-and-their-properties.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)
- APP-TEMPLATE-PROJECTS-128: the engine draws Attendees, a field of several people, by name, edits
  them with the people picker and sends only the changed fields.

---

## US-TEMPLATE-PROJECTS-003: Views of a database

**As a** member of the team who looks at the same work several ways,
**I want to** see a database as a table, a board, a timeline, a calendar, a list, a gallery, a chart, a feed or a map, filtered, sorted, grouped and searched as my saved views do,
**so that** I find what I need the way I did before the move.

**Status**: `[x]` Complete

**Area**: `VEW` · **E2E Spec**: `specs/templates/projects/views-of-a-database.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                   | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-029            | VEW-01 · the projects table counts its rows under the name column, held in place                            | ✅     |
| APP-TEMPLATE-PROJECTS-030            | VEW-02 · the project board holds a column per status, and a card dragged to In progress changes the status  | ✅     |
| APP-TEMPLATE-PROJECTS-031            | VEW-03 · the project timeline draws each project from its start to its end                                  | ✅     |
| APP-TEMPLATE-PROJECTS-032            | VEW-04 · the task calendar shows each task of the month on its due date                                     | ✅     |
| APP-TEMPLATE-PROJECTS-033            | VEW-05 · Home lists the open tasks of the reader and nobody else                                            | ✅     |
| APP-TEMPLATE-PROJECTS-034            | VEW-06 · the project gallery shows a card per project with its progress                                     | ✅     |
| APP-TEMPLATE-PROJECTS-035            | VEW-10 · Home arranges the open tasks, the next meetings and the projects in progress on one page           | ✅     |
| APP-TEMPLATE-PROJECTS-036            | VEW-11 · the saved views filter, sort and group: active projects, open tasks, and a person own open tasks   | ✅     |
| APP-TEMPLATE-PROJECTS-037            | VEW-12 · searching the projects keeps those that match                                                      | ✅     |
| APP-TEMPLATE-PROJECTS-038            | VEW-13 · a project page lays out its properties, its brief, its tasks and what links to it                  | ✅     |
| APP-TEMPLATE-PROJECTS-039            | VEW-07 · /tasks/chart draws the tasks by status as a bar chart, one bar per status                          | ✅     |
| APP-TEMPLATE-PROJECTS-040            | VEW-08 · the template adds a meeting feed at /meetings/feed showing each note with its body                 | ✅     |
| APP-TEMPLATE-PROJECTS-041            | VEW-09 · /meetings/map pins each meeting note that has a place, named after its meeting                     | ✅     |
| APP-TEMPLATE-PROJECTS-118            | VEW-03 · the project timeline draws the link from Website refresh to the onboarding emails that wait for it | ✅     |
| APP-TEMPLATE-PROJECTS-VEW-REGRESSION | The views of each database the template ships                                                               | ✅     |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/views-of-a-database.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## US-TEMPLATE-PROJECTS-004: Pages and their blocks

**As a** person who writes the team wiki,
**I want to** build pages from headings, text, callouts, toggles, code, links and pictures, nest them, open an item beside its database, and reuse one block on several pages,
**so that** the wiki reads as it did and stays easy to keep up.

**Status**: `[x]` Complete

**Area**: `REC` · **E2E Spec**: `specs/templates/projects/pages-and-their-blocks.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-042            | REC-01 · the onboarding page is built of headings, text, a callout and a toggle, with a page nested under it                                                                                             | ✅     |
| APP-TEMPLATE-PROJECTS-043            | REC-02 · a wiki page lays its links in columns, and each page of the sidebar carries an icon                                                                                                             | ✅     |
| APP-TEMPLATE-PROJECTS-044            | REC-04 · a wiki page links to another, and a project lists what links to it                                                                                                                              | ✅     |
| APP-TEMPLATE-PROJECTS-045            | REC-06 · Connect your AI shows its command and its client configuration as code blocks                                                                                                                   | ✅     |
| APP-TEMPLATE-PROJECTS-046            | REC-12 · a project opens as a side peek beside the table, at an address that reopens it                                                                                                                  | ✅     |
| APP-TEMPLATE-PROJECTS-047            | REC-13 · the wiki is a tree in the sidebar, each page with a breadcrumb to its parent                                                                                                                    | ✅     |
| APP-TEMPLATE-PROJECTS-048            | REC-03 · Tools we use shows a described picture of the tools and offers the brand guidelines as a file to download                                                                                       | ✅     |
| APP-TEMPLATE-PROJECTS-049            | REC-05 · the template shows one Who to ask block on the onboarding and the tools pages, kept in one place                                                                                                | ✅     |
| APP-TEMPLATE-PROJECTS-050            | REC-09 · the template makes the tasks table editable in place, so the arrow keys move between cells                                                                                                      | ✅     |
| APP-TEMPLATE-PROJECTS-111            | REC-11 · the template gives meeting notes a Weekly template, the default for a new note, its agenda already written, and repeats it every Monday at nine                                                 | ✅     |
| APP-TEMPLATE-PROJECTS-119            | REC-01 · the onboarding page holds a first-week checklist each reader ticks for herself                                                                                                                  | ✅     |
| APP-TEMPLATE-PROJECTS-120            | REC-02 · the onboarding page opens on a cover image across the page, above its title                                                                                                                     | ✅     |
| APP-TEMPLATE-PROJECTS-121            | REC-04 · Team rituals lists the pages that link to it, and its Onboarding entry leads there                                                                                                              | ✅     |
| APP-TEMPLATE-PROJECTS-122            | REC-06 · the client configuration on Connect your AI is a code block highlighted as JSON, with a copy button                                                                                             | ✅     |
| APP-TEMPLATE-PROJECTS-129            | REC-01 · the onboarding page passes the WCAG 2.1 A and AA rules, label in name included, for the admin and a member in both themes at 1280 and 390 pixels, each checklist button named Done and its step | ✅     |
| APP-TEMPLATE-PROJECTS-132            | REC-01 · onboarding ticks are private through the records API: a member reads none of the ticks of another person and removes none of them                                                               | ✅     |
| APP-TEMPLATE-PROJECTS-REC-REGRESSION | The pages and the blocks the template ships                                                                                                                                                              | ✅     |

### Needs a capability

| Row    | Capability                          | Gap record |
| ------ | ----------------------------------- | ---------- |
| REC-07 | Math equations in a page            | unrecorded |
| REC-08 | Presenting a page as slides         | unrecorded |
| REC-10 | Reading and editing pages offline   | DEC-1318   |
| REC-14 | Saving web pages into the workspace | unrecorded |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/pages-and-their-blocks.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## US-TEMPLATE-PROJECTS-005: Forms into a database

**As a** team that collects requests through forms,
**I want to** share a form whose answers become items of a database, with required and follow-up questions, the respondent recorded, a cover and a thank-you, and a copy by email,
**so that** requests reach the database complete, from inside the team or outside it.

**Status**: `[x]` Complete

**Area**: `FRM` · **E2E Spec**: `specs/templates/projects/forms-into-a-database.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                       | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-051            | FRM-01 · the template adds a Request form at /forms/request, open to anyone, whose answers become tasks, its title required                                                                     | ✅     |
| APP-TEMPLATE-PROJECTS-052            | FRM-02 · the template asks Needed by on the request form only when the request is urgent                                                                                                        | ✅     |
| APP-TEMPLATE-PROJECTS-053            | FRM-03 · a request sent from the form by a visitor with no account is taken anonymously, while a task added in the app names its author                                                         | ✅     |
| APP-TEMPLATE-PROJECTS-054            | FRM-04 · the template gives the request form a cover and a thank-you screen                                                                                                                     | ✅     |
| APP-TEMPLATE-PROJECTS-055            | FRM-05 · the template emails the admin a copy of each request                                                                                                                                   | ✅     |
| APP-TEMPLATE-PROJECTS-127            | FRM-01 · the public request form and the booking form take no record from their address: a task or record named in the query fills nothing in and changes nothing                               | ✅     |
| APP-TEMPLATE-PROJECTS-134            | FRM-03 · the request form asks for an address to answer: a request without one is refused, and a request, including one sent by a signed-in member, keeps the address and is assigned to nobody | ✅     |
| APP-TEMPLATE-PROJECTS-FRM-REGRESSION | Forms into a database as the template declares them                                                                                                                                             | ✅     |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/forms-into-a-database.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## US-TEMPLATE-PROJECTS-006: Buttons and automations

**As a** team that relies on buttons and on automations over its tables,
**I want to** press buttons that add or change items, and have the workspace react on its own when an item is added, a property changes or a schedule comes round, by editing items, notifying people, sending mail or calling a webhook,
**so that** the routine work runs without anyone remembering it.

**Status**: `[x]` Complete

**Area**: `AUT` · **E2E Spec**: `specs/templates/projects/buttons-and-automations.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-056            | AUT-01 · the projects toolbar buttons export, import and add a project, New project opening an empty one | ✅     |
| APP-TEMPLATE-PROJECTS-057            | AUT-05 · a nightly workflow puts the demo back to its seed on a schedule, once the host turns it on      | ✅     |
| APP-TEMPLATE-PROJECTS-058            | AUT-02 · a Mark done button on each task row sets the task to Done                                       | ✅     |
| APP-TEMPLATE-PROJECTS-059            | AUT-03 · the template adds a Kick off task to every new project                                          | ✅     |
| APP-TEMPLATE-PROJECTS-060            | AUT-04 · the template stamps the date a task is set to Done                                              | ✅     |
| APP-TEMPLATE-PROJECTS-061            | AUT-06 · the template closes the open tasks of a project set to Done                                     | ✅     |
| APP-TEMPLATE-PROJECTS-062            | AUT-07 · the template notifies a person in the app when a task is assigned to them                       | ✅     |
| APP-TEMPLATE-PROJECTS-063            | AUT-08 · the template emails the owner of a project when it is paused                                    | ✅     |
| APP-TEMPLATE-PROJECTS-064            | AUT-09 · the template posts each new meeting note to the team chat at TEAM_CHAT_WEBHOOK_URL              | ✅     |
| APP-TEMPLATE-PROJECTS-135            | AUT-04 · the template stamps the date on a task created Done, and every seeded Done task carries one     | ✅     |
| APP-TEMPLATE-PROJECTS-AUT-REGRESSION | The buttons and the automations the template ships                                                       | ✅     |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/buttons-and-automations.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## US-TEMPLATE-PROJECTS-007: Sites and published pages

**As a** team that publishes some of its pages to the web,
**I want to** dress the workspace in our name and colour, publish a page anyone reads, on our own domain, indexed by search engines, with embeds from our other tools,
**so that** what we share with the outside looks like us and is found.

**Status**: `[~]` Partial

**Area**: `APP` · **E2E Spec**: `specs/templates/projects/sites-and-published-pages.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                              | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-PROJECTS-065            | APP-02 · the workspace carries its own title, favicon, navigation and violet colour                    | ✅     |
| APP-TEMPLATE-PROJECTS-066            | APP-01 · the template publishes a team handbook at /handbook that anyone reads signed out              | ✅     |
| APP-TEMPLATE-PROJECTS-067            | APP-03 · the template tells, in its own notes, how to serve the published pages on the team own domain | ⏳     |
| APP-TEMPLATE-PROJECTS-068            | APP-04 · the template lists the handbook in its sitemap with a description for search engines          | ✅     |
| APP-TEMPLATE-PROJECTS-069            | APP-05 · the template embeds the team calendar in the Team rituals page                                | ✅     |
| APP-TEMPLATE-PROJECTS-APP-REGRESSION | The workspace looks like the team own                                                                  | ✅     |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/sites-and-published-pages.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## US-TEMPLATE-PROJECTS-008: Working together on pages

**As a** team that works on the same pages at once,
**I want to** see who else is on a page, comment and mention, get an inbox and reminders, see what changed and who read it, find my colleagues and subscribe to the meetings,
**so that** working together stays as easy as it was.

**Status**: `[x]` Complete

**Area**: `COL` · **E2E Spec**: `specs/templates/projects/working-together-on-pages.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                              | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-070            | COL-06 · a project lists its earlier changes, each with who made it                                                                    | ✅     |
| APP-TEMPLATE-PROJECTS-071            | COL-01 · the template shows on a project who else has it open                                                                          | ✅     |
| APP-TEMPLATE-PROJECTS-072            | COL-02 · a comment on a project names Ama, and the project drawer shows the conversation in its Comments tab                           | ✅     |
| APP-TEMPLATE-PROJECTS-073            | COL-03 · a person named in a comment finds it in her Inbox at /inbox, and the bell is in her sidebar                                   | ✅     |
| APP-TEMPLATE-PROJECTS-074            | COL-04 · a person sets a reminder for herself on a task, another member cannot read it, and it reaches her notifications once due      | ✅     |
| APP-TEMPLATE-PROJECTS-075            | COL-07 · the template counts the views of each wiki page for the admin                                                                 | ✅     |
| APP-TEMPLATE-PROJECTS-076            | COL-08 · the template adds a People page at /people listing the team                                                                   | ✅     |
| APP-TEMPLATE-PROJECTS-077            | COL-09 · the meetings come into a person calendar app as a feed, and a design crit with Ama is booked in her free times                | ✅     |
| APP-TEMPLATE-PROJECTS-123            | COL-06 · a person restores the version of a project from before a change, from its history                                             | ✅     |
| APP-TEMPLATE-PROJECTS-136            | COL-02 · a guest reads the projects but not their comment threads: the comments of a project answer her 404, while the team reads them | ✅     |
| APP-TEMPLATE-PROJECTS-COL-REGRESSION | Working together as the template wires it                                                                                              | ✅     |

### Needs a capability

| Row    | Capability                                    | Gap record |
| ------ | --------------------------------------------- | ---------- |
| COL-05 | Suggesting an edit for someone else to accept | unrecorded |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/working-together-on-pages.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)
- APP-TEMPLATE-PROJECTS-136 is a product ruling: a guest reads a project but not its comment thread.
  The thread is the team's working conversation, it may name what the guest is not shown (a
  budget, a stakeholder's address), and she may not take part in it. The projects table keeps the
  reading of its comments to the admin and the member (`permissions.readComments`).

---

## US-TEMPLATE-PROJECTS-009: Sharing, members and permissions

**As a** admin who decides who reads and edits what,
**I want to** share with the whole team or one person, keep admins and members apart, organise people in groups and private sections, set permissions per database, and turn on two-step verification,
**so that** each person reaches what is theirs, and nothing more.

**Status**: `[x]` Complete

**Area**: `ACC` · **E2E Spec**: `specs/templates/projects/sharing-members-and-permissions.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                        | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-078            | ACC-01 · everyone reads the projects, and My tasks gives each person their own and nobody else                                                                   | ✅     |
| APP-TEMPLATE-PROJECTS-079            | ACC-02 · the workspace has an admin and a member, and the console is the admin alone                                                                             | ✅     |
| APP-TEMPLATE-PROJECTS-080            | ACC-05 · a member edits every database but deletes from none, each delete answered 404                                                                           | ✅     |
| APP-TEMPLATE-PROJECTS-081            | ACC-03 · the Design and Engineering groups are the console own, and the design crit notes open to a member once an admin puts him in Design                      | ✅     |
| APP-TEMPLATE-PROJECTS-082            | ACC-04 · each person sees in her sidebar only the teams she belongs to, and a team she is not in answers 404                                                     | ✅     |
| APP-TEMPLATE-PROJECTS-083            | ACC-06 · a person turns two-step sign-in on from her own Account page, and a two-step sign-in has its code page                                                  | ✅     |
| APP-TEMPLATE-PROJECTS-110            | ACC-07 · the template lets Leo, a member, ask to invite a freelance designer as a guest who reads, and Ama, the admin, approves the request                      | ✅     |
| APP-TEMPLATE-PROJECTS-124            | ACC-02 · the team has an admin, a member and a guest who reads, and the People page says which                                                                   | ✅     |
| APP-TEMPLATE-PROJECTS-126            | ACC-05 · a guest with two-step sign-in on reads the projects and the tasks without the team-only fields, no team, and no team-only table                         | ✅     |
| APP-TEMPLATE-PROJECTS-130            | ACC-05 · every link inside the app a guest is offered, once her second step is on, opens for her, and so does every link on a member Home                        | ✅     |
| APP-TEMPLATE-PROJECTS-131            | ACC-05 · a member edits only her own People entry, never whether she is an admin, member or guest, her address or her account, while the admin edits every entry | ✅     |
| APP-TEMPLATE-PROJECTS-133            | ACC-06 · the sign-in page leads to the forgotten-password page, which leads back, as the page where a new password is chosen does                                | ✅     |
| APP-TEMPLATE-PROJECTS-ACC-REGRESSION | Sharing and permissions as the template declares them                                                                                                            | ✅     |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/sharing-members-and-permissions.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## US-TEMPLATE-PROJECTS-010: Administration and security

**As a** admin responsible for the security of the workspace,
**I want to** read who changed what, see how the workspace is used, sign people in through the company identity provider and provision them, claim our domain, search the content, keep data only as long as needed, and know how to hand over the work of a colleague who leaves,
**so that** the workspace meets the company rules.

**Status**: `[~]` Partial

**Area**: `ADM` · **E2E Spec**: `specs/templates/projects/administration-and-security.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                  | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-084            | ADM-03 · the activity log names Leo on the task he changed                                                                                                                 | ✅     |
| APP-TEMPLATE-PROJECTS-085            | ADM-04 · the console overview welcomes the admin and counts the people                                                                                                     | ✅     |
| APP-TEMPLATE-PROJECTS-086            | ADM-01 · the template signs people in through the company SAML identity provider                                                                                           | ✅     |
| APP-TEMPLATE-PROJECTS-087            | ADM-02 · the template lets the identity provider list and add people over SCIM                                                                                             | ✅     |
| APP-TEMPLATE-PROJECTS-088            | ADM-05 · a person with a larkspur.example address joins on her own as a member, while sign-up stays closed to every other address                                          | ✅     |
| APP-TEMPLATE-PROJECTS-089            | ADM-06 · the admin searches the content of every table from the console, which a member cannot                                                                             | ✅     |
| APP-TEMPLATE-PROJECTS-090            | ADM-07 · meeting notes are kept two years from their meeting, then the daily sweep removes them                                                                            | ✅     |
| APP-TEMPLATE-PROJECTS-091            | ADM-10 · the template tells, in its own notes, how to stream its activity log to a security tool                                                                           | ⏳     |
| APP-TEMPLATE-PROJECTS-092            | ADM-11 · the template tells, in its own notes, what the admin API reads                                                                                                    | ⏳     |
| APP-TEMPLATE-PROJECTS-093            | ADM-12 · when a person leaves, the admin hands her open tasks and her projects to someone else in one run                                                                  | ✅     |
| APP-TEMPLATE-PROJECTS-108            | ADM-08 · the template keeps admin sessions to the office network 10.20.0.0/16 and this machine: from any other address an admin request is answered as one with no session | ✅     |
| APP-TEMPLATE-PROJECTS-109            | ADM-09 · every guest must enrol a second factor: until she does, the API answers her 404 and every page sends her to /account                                              | ✅     |
| APP-TEMPLATE-PROJECTS-ADM-REGRESSION | Administration as the template ships it                                                                                                                                    | ✅     |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/administration-and-security.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## US-TEMPLATE-PROJECTS-011: The API and AI clients

**As a** team whose scripts and AI tools read the workspace,
**I want to** reach the databases through an API with keys of our own, let an AI client read them over MCP, send changes to other services and run code of our own beside the config,
**so that** our tools keep working with the workspace after the move.

**Status**: `[x]` Complete

**Area**: `INT` · **E2E Spec**: `specs/templates/projects/the-api-and-ai-clients.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                               | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-094            | INT-01 · a member creates an API key, and a script reads the projects with it and not without                                           | ✅     |
| APP-TEMPLATE-PROJECTS-095            | INT-03 · Connect your AI says how to turn MCP on for this server, whose endpoint then asks an AI client for a key                       | ✅     |
| APP-TEMPLATE-PROJECTS-096            | INT-02 · the template sends each new task to the outside service at TASKS_WEBHOOK_URL                                                   | ✅     |
| APP-TEMPLATE-PROJECTS-097            | INT-08 · the team own function at /fn/projects/status answers each project status and progress to a caller with a key, and nobody else  | ✅     |
| APP-TEMPLATE-PROJECTS-125            | INT-03 · with MCP turned on as the scaffold says, an AI client holding a person key lists the projects, the tasks and the meeting notes | ✅     |
| APP-TEMPLATE-PROJECTS-INT-REGRESSION | The API and the AI clients as the template wires them                                                                                   | ✅     |

### Needs a capability

| Row    | Capability                                            | Gap record |
| ------ | ----------------------------------------------------- | ---------- |
| INT-07 | Live previews of the content of other tools in a page | unrecorded |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/the-api-and-ai-clients.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## US-TEMPLATE-PROJECTS-012: AI in the workspace

**As a** team that uses an AI assistant every day,
**I want to** ask an assistant about the workspace, have AI fill a property, search the wiki through it, turn a meeting recording into notes, and run an agent on a schedule,
**so that** the AI we rely on comes along, run by our own provider.

**Status**: `[x]` Complete

**Area**: `AI` · **E2E Spec**: `specs/templates/projects/ai-in-the-workspace.spec.ts`

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                              | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-098           | AI-01 · a person asks the workspace assistant at /assistant about her work and it answers in the chat                                                                                                                  | ✅     |
| APP-TEMPLATE-PROJECTS-099           | AI-02 · a meeting note written in the app gets its summary filled in by AI                                                                                                                                             | ✅     |
| APP-TEMPLATE-PROJECTS-100           | AI-03 · the workspace assistant answers from the handbook, the onboarding page words reaching the model                                                                                                                | ✅     |
| APP-TEMPLATE-PROJECTS-101           | AI-04 · a recording added to a meeting note is transcribed into the note                                                                                                                                               | ✅     |
| APP-TEMPLATE-PROJECTS-102           | AI-05 · the weekly digest agent, holding the weekly-review skill, writes the week in review on its Monday schedule and a project wrap-up when a project is done, and reaches the research server the operator declared | ✅     |
| APP-TEMPLATE-PROJECTS-AI-REGRESSION | AI in the workspace as the template uses it                                                                                                                                                                            | ✅     |

### Needs a capability

| Row   | Capability                          | Gap record |
| ----- | ----------------------------------- | ---------- |
| AI-06 | Creating and editing images with AI | unrecorded |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/ai-in-the-workspace.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## US-TEMPLATE-PROJECTS-013: Templates to start from

**As a** person setting up a new workspace,
**I want to** find the other templates and start from one,
**so that** I do not begin from a blank page.

**Status**: `[ ]` Not Started

**Area**: `BLD` · **E2E Spec**: `specs/templates/projects/templates-to-start-from.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                  | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-PROJECTS-103            | BLD-06 · the template tells, in its own notes, where to find the other templates and how to start from one | ⏳     |
| APP-TEMPLATE-PROJECTS-BLD-REGRESSION | Templates to start from, once the template points at them                                                  | ⏳     |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/templates-to-start-from.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## US-TEMPLATE-PROJECTS-014: Import, export and the trash

**As a** person responsible for the data,
**I want to** bring files and other tools in, take the databases out as CSV, back the workspace up and restore what was deleted,
**so that** the data is never stuck or lost.

**Status**: `[~]` Partial

**Area**: `OPS` · **E2E Spec**: `specs/templates/projects/import-export-and-the-trash.spec.ts`

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                        | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------ | ------ |
| APP-TEMPLATE-PROJECTS-104            | OPS-01 · Import CSV above the projects adds the rows of a CSV file                               | ✅     |
| APP-TEMPLATE-PROJECTS-105            | OPS-02 · Export CSV above the projects downloads projects.csv, a header and one line per project | ✅     |
| APP-TEMPLATE-PROJECTS-106            | OPS-03 · the template tells, in its own notes, how to back up the workspace and restore it       | ⏳     |
| APP-TEMPLATE-PROJECTS-107            | OPS-04 · the template adds a Trash page for projects, where a deleted project is restored        | ✅     |
| APP-TEMPLATE-PROJECTS-OPS-REGRESSION | The projects come in and go out as the template wires it                                         | ✅     |

### Implementation References

- Template config: `src/templates/projects/app.yaml`, `src/templates/projects/config/`
- E2E spec: `specs/templates/projects/import-export-and-the-trash.spec.ts` (helpers in `specs/templates/projects/larkspur.ts`)

---

## Areas with no criterion

The native mobile and desktop apps (area `MOB`) are in scope but neither the engine nor the template offers them, so the area has no story and its rows are listed here.

### Needs a capability

| Row    | Capability                                | Gap record |
| ------ | ----------------------------------------- | ---------- |
| MOB-01 | Native iOS and Android apps, with widgets | DEC-1318   |
| MOB-02 | Desktop apps for Mac and Windows          | DEC-1318   |
