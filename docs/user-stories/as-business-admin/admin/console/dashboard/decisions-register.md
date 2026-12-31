# Console — Decisions

> **Feature Area**: Admin Dashboard — the Decisions register (`/_admin/decisions`)
> **Config**: `src/admin/config/pages/decisions.ts` (`/decisions`, `/decisions/:id`)
> **E2E Specs**: `specs/admin/console/dashboard/decisions-register.spec.ts`
> **Platform half**: [`as-business-admin/admin/decisions/catalog.md`](../../decisions/catalog.md) — `app.decisions[]` and `GET /api/admin/decisions`

---

## Overview

Every other console surface answers **what** the app is: its tables, its automations, its
variables. None of them answers **why** any of it is that way.

An operator who inherits a running app can read that `DATABASE_URL` points at Postgres and still
not know that it used to be SQLite, that the write lock was hit daily once a third team started
importing, or that the record saying so is still in the register with its status set to
`superseded`. The reasoning traditionally lives somewhere the config does not travel to — a wiki,
a thread, a person who has left. `/_admin/decisions` is the page where the config explains itself.

Like every other console surface it is **synthesized config, not bespoke React**: a `Page` tree of
generic `table`, `container`, `text` and `link` components bound to one endpoint by
`dataSource.system`. It behaves as Links, Records and Environment do.

---

## US-ADMIN-CONSOLE-DASHBOARD-DECISIONS-REGISTER: Read why the app is the way it is, and follow one decision to the one that replaced it

**As a** Sovrium operator who inherited a running app,
**I want to** scan the decisions its config declares and open any one of them in full,
**so that** I can tell whether a property I am about to change was chosen deliberately, and find
the record that explains it before I change it.

### Shape

```
/_admin/decisions                            /_admin/decisions/{id}
├─ provenance line  (where the register is)  ├─ back link
└─ register grid → /api/admin/decisions      └─ the ONE record the URL names
   ID · Title · Status · Date · Touches         ├─ h2  the decision's own title
   · Superseded by · Actions(Open)              ├─ h3  Context / Decision / Consequences
   search box above · sort from the headers     └─ aside  Record
                                                    Status · Date · Deciders
                                                    · Supersedes?  · Superseded by?
                                                    · Touches · Source
```

Both routes bind the **same** endpoint, because there is no per-id read: the register is one small
array the endpoint builds synchronously from the decoded config, so the document costs exactly the
request the register does.

### Read-only, and structurally so

[ADR-022](../../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md)
authorises the register as an **introspection** surface: reading the running configuration is
observability, mutating it is authoring.

There is no edit control here because there is nothing to edit against. `GET /api/admin/decisions`
is the only address the register has, a decision is changed in `app.ts` and redeployed, and the
page **says so** where an operator would look for a button:

> Declared in app.ts. Changed there and redeployed, never here.

That one sentence is the only thing on the register that is not data. It is there rather than
absent because "read-only" on its own answers the wrong question: an operator who cannot edit here
needs to know **where** the record is instead, and the answer is a file in their own repository.

### Why two routes and not `?id=`

A `?id=` view switch on one route is not expressible: `page.query` requires a **closed `enum`** (an
out-of-list URL value clamps to the default), and the ids belong to the host app's register, which a
platform-owned preset compiled into the binary cannot enumerate. A path segment has no such
allow-list, so the document is `/decisions/:id` — the shape `/links/:slug`, `/users/:email` and
`/tables/:table` already take.

### Status, order and lineage

| Reading                                               | Why it is not a control of its own                                                                                                                                                                        | What the page offers                                                                                                                                            |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `all · accepted · proposed · superseded` status chips | The endpoint takes no parameters by design, a `table` has no static row predicate, and a `visibility.query` gate over four copies of the grid renders four identical unfiltered tables                    | **Sorting by Status** from its header, which gathers the statuses into runs a reader scans over rows the grid holds in full (`-005`)                            |
| Newest first                                          | The endpoint returns the **declared** order deliberately — ordering is a reading choice and belongs to the surface that makes it — and this surface cannot make it: the table schema has no `defaultSort` | The declared order, which is at least a fact about the file, plus sorting from any column header for a reader who wants it by date (`-002`, `-005`)             |
| One lineage cell — `supersedes ADR-002`               | A column binds ONE field and there is no cell template, so the two directions would be two columns of mostly empty cells                                                                                  | The grid carries the direction that changes what a reader should DO (`Superseded by`); the document carries both, as links, in the record rail (`-013`, `-014`) |

### Status is a quiet badge, told apart by its dot

The console has one status policy, and the register follows it. A status is a **quiet** badge — its
word in muted ink beside a coloured dot — unless something broke: only a failed run, exhausted
retries, an expired token, a connection to reconnect or an unset required variable is drawn
**loud**, in the destructive ink. No status of a decision is a failure, so all three are quiet, and
the dot carries the reading: `accepted` the positive dot, `proposed` the progress dot (the one record
an operator might still argue with), `superseded` the neutral one (history that stays readable
without competing with what is in force).

`cellStyle.className` applies to the `<td>` and to the `<span>` inside it; the badge recipe scopes
every rule to the `span`.

### A stale id keeps its heading and its way out

An id in the URL naming no record renders **no document at all**. The row template is removed at
zero surviving rows, and that path has no `emptyMessage` slot.

The page's own heading and the back link therefore sit deliberately **outside** the record binding,
so whatever the URL says the page still names itself and still has a way out. `-016` holds that
contract.

### Dates and lists read the way a person writes them

The rail's date reads as a locale date, and an array of scalars is joined by a comma and a space
(`-012`). The Date column has the same format and sorts on the calendar (`-018`).

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-DECISIONS-001          | The register renders in the shell and names itself once: exactly ONE `h1` ("Decisions", `sr-only`), with the trail leaf and the document title both naming the surface                                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-DECISIONS-002          | The grid publishes one row per declared decision, in the **declared** order, under seven columns: ID · Title · Status · Date · Touches · Superseded by · Actions                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-DECISIONS-003          | Status renders its own word as a quiet badge: the word in muted ink, never the destructive ink kept for what broke, beside a status dot whose colour tells the three apart, `accepted`, `proposed` and `superseded` each its own                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-DECISIONS-004          | Searching from the box above the register narrows it in the BROWSER: the read carrying the term comes back with every record and no `appliedQuery`, and clearing restores every row                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-DECISIONS-005          | Each of the six field columns declares itself sortable from its header and the Actions column does not, and sorting by **Status** really reorders the register (accepted, then proposed, then superseded), with a second click reversing it                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-DECISIONS-006          | One visible sentence says the register is declared in the operator's config file, changed there and redeployed, where an edit control would stand, and no Edit / Delete / New control is painted anywhere                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-DECISIONS-007          | An app declaring no `decisions[]` has no Decisions destination: its address answers **404**, like any undeclared address, and the sidebar offers no Decisions row                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-DECISIONS-008          | **Open** is an item of the row's action menu, whose trigger is in the tab order, reached and chosen from the keyboard, never a row click, and reaches the decision its row names                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-DECISIONS-009          | The grid owns its own scroll box: the register fills the page and overflows a scroller of its own, and the shell's content column does not scroll                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-DECISIONS-010          | The document's `h1` names the SURFACE and the trail's leaf names the RECORD, the id segment carrying no label of its own                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-DECISIONS-011          | The document reads as one outline (`h1` Decision → `h2` the record's title → `h3` Context / Decision / Consequences / Record), each part carrying the record's own prose                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-DECISIONS-012          | The record rail carries Status · Date · Deciders · Touches · Source, `Source` naming the FILE and not an index; the date reads as a locale date (`Jun 1, 2026`), never the declared ISO spelling; a multi-entry array prints every entry joined by a comma and a space (the exact string, not an order); and the status row reproduces the grid's `valueLabels` spelling through a computed `capitalize`, asserted as `text-transform` because CSS leaves `textContent` raw and both text oracles are therefore wrong | ✅     |
| ADMIN-DASHBOARD-DECISIONS-013          | A lineage row is drawn only where the record has one: both directions on both ends of one pair, with a lineage-free record as the control                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-DECISIONS-014          | A lineage value is a LINK, and following it lands on the record it names, walkable in both directions                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-DECISIONS-015          | The URL selects exactly ONE record out of the whole register, and no other record's prose reaches the page                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-DECISIONS-016          | An id naming no record still tells the reader where they are and how to leave: **200** with no document body, the page still naming itself, still showing the id in its trail, and still offering the back link                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-DECISIONS-017          | The back link returns to the register with every row: the one exit a page with no sidebar row of its own draws for itself                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-DECISIONS-018          | The register's Date column reads each date in the operator's locale (`Jun 1, 2026`), never the declared ISO spelling, and sorting by Date still orders by the calendar rather than by the label                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-DECISIONS-019          | The register's column heads stay over their columns while the decisions scroll under them inside the grid's own box (after first proving the rows moved), so a decision read below the fold is still under a labelled column                                                                                                                                                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-DECISIONS-REGRESSION   | An operator scans the register, finds the decision behind a property, opens it, reads its four parts, and walks its lineage to the record it replaced                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-DECISIONS-REGRESSION-2 | An operator looks for the register on an app that declares none, and finds no such destination — a 404 and no sidebar row — rather than an empty page                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-DECISIONS-REGRESSION-3 | An operator scans a register long enough to scroll, and reads it without the shell moving under them                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-DASHBOARD-DECISIONS-REGRESSION-4 | An operator searches the register from the box above it, and the grid narrows in the browser, at six records and at a length that scrolls                                                                                                                                                                                                                                                                                                                                                                             | ⏳     |

### E2E spec ID → file mapping

| Spec ID range                                                          | Spec file                                                  |
| ---------------------------------------------------------------------- | ---------------------------------------------------------- |
| ADMIN-DASHBOARD-DECISIONS-001 .. -018 + -REGRESSION, -REGRESSION-2, -3 | `specs/admin/console/dashboard/decisions-register.spec.ts` |

Three `@regression` tests rather than one, because two criteria have a GIVEN the main workflow
cannot hold: `-007` needs an app that declares **no** register, and `-009` needs one long enough to
overflow its own scroll box. Regression coverage is collective across a file's regression tests.

### What this spec file deliberately does NOT cover

`app.decisions[]` and its six lineage refusals, and `GET /api/admin/decisions` with its flat status
counts, are the **platform** half and are covered by their own unit tests and by
`ADMIN-DECISIONS-CATALOG-001..010`. Nothing here re-asserts either: a business app's own spec is
never the sole coverage of a platform capability, and deleting this console page must not take a
platform test with it.

### Implementation References

- **Surface**: `src/admin/config/pages/decisions.ts` — the register and the one document that reads out of it
- **Endpoint**: `/api/admin/decisions`, read by `src/admin/config/pages/dashboard-decisions.page.json` and `src/admin/config/pages/dashboard-decision.page.json`
- **Nav row**: `src/admin/config/components/console-shell.ts` — the `data-nav-decisions` row of the `console-shell` template's sidebar, drawn with the `scroll-text` glyph
- **Copy**: `src/admin/config/i18n/console.ts` (`admin.decisions.*`), `src/admin/config/i18n/chrome.ts` (the crumb and the two document titles), `src/admin/config/i18n/fr.ts` (FR at parity)
- **Schema**: `src/domain/models/app/decisions/` — `DecisionSchema`, `DecisionsSchema`, and the cross-record lineage rules
- **E2E Spec**: `specs/admin/console/dashboard/decisions-register.spec.ts`

### Notes

**Where the row sits.** `ADMIN-DASHBOARD-DATA-NAV-025` holds the row's position in the Instance
group.

**Why this file is not called `decisions.md`.** The story check
(`scripts/progress/check-progress.ts`) skips any file of that name, which is the decisions
register's.

**The document has no sidebar row of its own, and needs none.** Every flat row matches by `prefix`,
so `/decisions/ADR-007` still marks Decisions current — asserted on a register-less app, because the
navigation claim has to hold regardless of what the document finds.

### Cross-References

- [Decisions catalog API](../../decisions/catalog.md) — the endpoint this surface binds
- [Data navigation](data-nav.md) — the sidebar taxonomy this joins
- [Links](links-data.md) — the neighbouring surface whose Open action this one follows
