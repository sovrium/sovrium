# Table Permissions — Public Anonymous Read (`read: all`)

> **Feature Area**: Tables - Table-level permissions (public / anonymous read)
> **Schema**: `src/domain/models/app/tables/permissions.ts` (`read: 'all'` literal) — enforced in `src/presentation/api/middleware/auth.ts` + `src/domain/models/app/auth/permission-evaluator-service.ts`
> **E2E Specs**: `specs/tables/permissions/public-anonymous-read.spec.ts`

---

## Overview

`permissions.read` accepts three shapes: a role array (`['admin', 'member']`), `'authenticated'`, and **`'all'`**. The schema documents `'all'` as:

> `'all'` — Everyone (**including unauthenticated users**)

and the domain evaluator `hasReadPermission` returns `true` for `read === 'all'` for any role. This is the contract public-facing apps depend on: the `events` template's public `/` lists open events, the `blog` template's public `/` lists published posts — both tables declare `read: all` precisely so an anonymous visitor can read them.

### Intended behavior

`permissions.read: 'all'` grants anonymous (unauthenticated) read of that table's records API, tightly scoped:

1. **Reads only** — GET list (`/api/tables/:t/records`), GET single record (`/api/tables/:t/records/:id`), and GET figures (`/api/tables/:t/aggregate`, the read a KPI and a chart draw from). Writes stay 401 for anonymous unless separately granted, and a request for deleted records (`?deleted=true` or `?includeDeleted=true`) on any of them is refused as the trash is.
2. **Opt-in per table** — only tables whose resolved `read` is `'all'`. A table with `read: [roles]` or no grant still 401s anonymous (anti-enumeration preserved).
3. **Field-level + row-level read permissions still apply** to the anonymous principal exactly as to any role.

A public `table` bound to a `read: all` table renders its rows for an anonymous visitor.

See **DEC-059** for the full contract decision.

### `read: 'all'` or a public view

`read: 'all'` opens the whole TABLE to visitors: every row, every column a guest's field grants allow, on the two record read routes. When only a slice should be public — some columns, some rows, a fixed order — keep the table private and publish one view instead: `views[].permissions: { public: true }` with its `fields` as the column whitelist (`US-TABLES-VIEWS-PUBLIC`), shown on a page through `dataSource.view` (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-BINDING`). The two are independent: a public view does not open the table's records routes, and `read: 'all'` on a table does not make its views reachable without a session.

**Competitive context**: PostgREST, Supabase, and Hasura all expose a public/anon read role gated per table/row policy; a "public read" table is a first-class concept. Sovrium's `read: all` is that concept — it admits the anonymous caller.

---

## US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ: A `read: all` table is readable by anonymous visitors

**As a** developer building a public-facing app (events list, blog, catalog),
**I want to** mark a table `read: all` and have anonymous visitors read its records through the API and any page component bound to it,
**so that** my public pages render live data without forcing every visitor to sign in — while writes and non-public tables stay locked down.

### Configuration

```yaml
tables:
  - name: events
    # Public read: the / page lists events without sign-in; writes stay with the team.
    permissions:
      read: all
      create: [admin, member]
      update: [admin, member]
      delete: [admin]
    fields:
      - name: name
        type: single-line-text
      - name: event_date
        type: date
pages:
  - id: '1'
    name: home
    path: /
    components:
      - type: table
        dataSource:
          table: events
        columns:
          - field: name
          - field: event_date
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                            | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-PUBLIC-READ-001          | Anonymous GET `/api/tables/:t/records` on a `read: all` table returns **200** with the rows (not 401)                                                                                                                                                                                                | ✅     |
| APP-TABLES-PUBLIC-READ-002          | Anonymous GET `/api/tables/:t/records/:id` on a `read: all` table returns **200** for a single record                                                                                                                                                                                                | ✅     |
| APP-TABLES-PUBLIC-READ-003          | Anonymous GET on a table WITHOUT a public read grant (`read: [admin]`) still returns **401** (public read is opt-in)                                                                                                                                                                                 | ✅     |
| APP-TABLES-PUBLIC-READ-004          | Anonymous WRITE (POST create) on a `read: all` table with no public create grant still returns **401** (reads-only scope)                                                                                                                                                                            | ✅     |
| APP-TABLES-PUBLIC-READ-005          | A public page's `table` bound to a `read: all` table renders its rows for an anonymous visitor with **no** `role="alert"` "Failed to load data" banner                                                                                                                                               | ✅     |
| APP-TABLES-PUBLIC-READ-006          | An anonymous list asking for deleted records (`?includeDeleted=true`) is refused as an anonymous read of the trash is, and no deleted record reaches the visitor                                                                                                                                     | ✅     |
| APP-TABLES-PUBLIC-READ-REGRESSION   | End-to-end: anonymous reads a `read: all` table (list + single), is denied writes and non-public tables, and the public table renders cleanly                                                                                                                                                        | ✅     |
| APP-TABLES-PUBLIC-READ-007          | A visitor is refused the records of a table whose override keeps them to signed-in callers, even though its own block says all, and her record is not stored                                                                                                                                         | ✅     |
| APP-TABLES-PUBLIC-READ-REGRESSION-2 | A visitor is judged on the rules a table inherits                                                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-PUBLIC-READ-008          | A visitor reading or creating records on a public table never receives a field declared for signed-in readers, while a signed-in reader does                                                                                                                                                         | ✅     |
| APP-TABLES-PUBLIC-READ-REGRESSION-3 | A visitor reads a public directory whose phone line is kept to signed-in readers                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-PUBLIC-READ-009          | A KPI and a chart on a public page show a signed-out visitor the figures of a `read: all` table, with no error                                                                                                                                                                                       | ✅     |
| APP-TABLES-PUBLIC-READ-010          | A visitor's figures (`GET /api/tables/:t/aggregate`) on a `read: all` table count only the rows the table's row rule shows her, and each group of a grouped read is narrowed the same way                                                                                                            | ✅     |
| APP-TABLES-PUBLIC-READ-011          | A visitor cannot sum, group by or filter on a field kept to signed-in readers: each is answered 404, exactly as a field that does not exist, while a signed-in reader is answered                                                                                                                    | ✅     |
| APP-TABLES-PUBLIC-READ-012          | A visitor's figures read on a table not open to everyone is answered exactly as one on a table that does not exist (401, same body), and carries no figure                                                                                                                                           | ✅     |
| APP-TABLES-PUBLIC-READ-013          | A visitor's figures read asking for deleted records (`?includeDeleted=true` or `?deleted=true`) is refused exactly as an anonymous read of the trash is, and a deleted record is never counted                                                                                                       | ✅     |
| APP-TABLES-PUBLIC-READ-REGRESSION-4 | A visitor reads the figures of a public table, and none she may not read                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-PUBLIC-READ-014          | On an app with no `auth` block, a visitor's list, single read and figures of a table that does not open `read` to everyone are answered exactly as a table that does not exist (404, same body), while a `read: all` table is served                                                                 | ✅     |
| APP-TABLES-PUBLIC-READ-015          | On an app with no `auth` block, a visitor's create, update and delete on a table that does not open that operation to everyone answer 404 and change nothing, while a table opening them with `all` accepts each one                                                                                 | ✅     |
| APP-TABLES-PUBLIC-READ-016          | On an app with no `auth` block, a table granting its operations to `authenticated` admits nobody, since nobody can sign in                                                                                                                                                                           | ✅     |
| APP-TABLES-PUBLIC-READ-017          | On an app with no `auth` block, a server-rendered page shows a visitor the records of a `read: all` table and none of a table that does not open `read` to everyone, and a record page of that table answers 404                                                                                     | ✅     |
| APP-TABLES-PUBLIC-READ-018          | On an app with no `auth` block, the list of tables (`GET /api/tables`) names only the tables that open `read` to everyone                                                                                                                                                                            | ✅     |
| APP-TABLES-PUBLIC-READ-019          | On an app with no `auth` block, a list over a table with a read rule, drawn by its children or by its item template, carries only the rows the rule admits, in the page the server sends and after it loads, as the records API lists them                                                           | ✅     |
| APP-TABLES-PUBLIC-READ-020          | On an app with no `auth` block, a list nested in each row of another list draws only the rows the read rule admits, in every row                                                                                                                                                                     | ✅     |
| APP-TABLES-PUBLIC-READ-021          | On an app with no `auth` block, the record page and the collection page of a row the read rule excludes answer 404, exactly as a record that does not exist, while an admitted row is shown                                                                                                          | ✅     |
| APP-TABLES-PUBLIC-READ-022          | On an app with no `auth` block, a KPI over a table with a read rule draws, in the page the server sends, the figure of the rows the rule admits, the figure the records API answers                                                                                                                  | ✅     |
| APP-TABLES-PUBLIC-READ-023          | On an app with no `auth` block, the RSS feed of a collection over a table with a read rule carries only the rows the rule admits                                                                                                                                                                     | ✅     |
| APP-TABLES-PUBLIC-READ-024          | On an app with no `auth` block, a grid, a gallery, a board and a chart over a table with a read rule, the sitemap and the CSV export show only the rows the rule admits                                                                                                                              | ✅     |
| APP-TABLES-PUBLIC-READ-025          | On an app with no `auth` block, the search palette finds the rows of a table with a read rule that the rule admits and never one it excludes                                                                                                                                                         | ✅     |
| APP-TABLES-PUBLIC-READ-026          | On an app with no `auth` block, a read rule naming the signed-in person admits no row to a visitor, on a page as on the records API                                                                                                                                                                  | ✅     |
| APP-TABLES-PUBLIC-READ-027          | On an app with no `auth` block, a field kept to signed-in readers reaches no visitor, on the records API or on a page, while the rest of the record does                                                                                                                                             | ✅     |
| APP-TABLES-PUBLIC-READ-028          | On an app with no `auth` block, a page leaves out a value a record copies from a related record the read rule excludes, or from a related field kept to signed-in readers: in a list, on a record page, in a collection page's title, description and previous and next links, and in its RSS feed   | ✅     |
| APP-TABLES-PUBLIC-READ-029          | On an app with no `auth` block, a hosted form, on its own page or embedded in another, offers a visitor only the related records the read rule admits, and refuses a submitted link to an excluded record exactly as one to a record that does not exist                                             | ✅     |
| APP-TABLES-PUBLIC-READ-030          | On an app with no `auth` block, a form refusing a value already taken names the field only when the visitor may read that value on the record holding it, and otherwise answers with its generic refusal                                                                                             | ✅     |
| APP-TABLES-PUBLIC-READ-031          | The page a visitor is served names no column she may not read in what it hands its grids and lists (a field list, a field's type, a permission flag, a drawn heading, the address of a read), while a reader who may read the column is served it, and each is served the values she may read        | ✅     |
| APP-TABLES-PUBLIC-READ-032          | On an app with no `auth` block, a page names to its visitor only the fields, choices and views the records API serves her, on SQLite and on PostgreSQL; a form keeps the question its author wrote on a field she may only write                                                                     | ✅     |
| APP-TABLES-PUBLIC-READ-033          | On an app with no `auth` block, a visitor fills in a field she may write and not read, by a step on a row and by the question of a form in a drawer, and what she sent is stored; the question is drawn empty, and left empty it changes nothing                                                     | ✅     |
| APP-TABLES-PUBLIC-READ-034          | On an app with no `auth` block, a page offers its visitor only the fields she may write: a field whose `write` is `authenticated` or names roles gets no input in a form and no editor in a grid cell, and a step writing one she does not read either is not drawn; saving the form stores the rest | ✅     |

### A visitor is judged on the rules a table inherits (`-007`)

**Whether a table is open to a signed-out visitor is decided on its resolved rules** — the inherited ones with the override applied, the same rules every signed-in caller is judged on. Only a resolved `'all'` opens it; anything else answers `401`, and nothing is written.

### A visitor never holds the `authenticated` grant (`-008`)

A visitor let in by a table's `read: 'all'` or `create: 'all'` is still signed out. A field declared `read: 'authenticated'` is for signed-in readers, so it is left out of every record a visitor lists or opens, and out of the record handed back after her own create — the value she sent is stored, but not echoed back. The table opening to everyone does not open the fields it keeps to signed-in readers.

### A visitor reads a public table's figures (`-009` … `-013`)

A KPI or a chart reads its figures from `GET /api/tables/:t/aggregate`.

The figures read follows the rules the record reads follow, and no wider:

- only a table whose resolved `read` is `'all'`; any other table is answered exactly as a table that does not exist;
- the table's row rule narrows the figures as it narrows the rows, and a grouped read is narrowed group by group;
- a field kept to signed-in readers can be neither aggregated, grouped by nor filtered on (each a 404, as for any reader the field rule leaves out): a sum prints values, a group name IS a value, and a count per guessed value is an oracle;
- a request for deleted records is refused as the trash is.

### An app with no `auth` block opens only what says `all` (`-014` … `-018`)

**On an app with no `auth` block, a visitor holds exactly the operations a table opens with `all`**, read included, on the records API and on server-rendered pages alike. Every other operation, on every other table, answers as a table that does not exist (`404`, the same body) and changes nothing. `authenticated` admits nobody there, since nobody can sign in. To open one table fully, declare `permissions: { read: all, create: all, update: all, delete: all }` on it.

The operator console mounted into an app is not concerned: it renders the host app's tables under the host app's own sign-in.

### A table's read rule holds on every read path of an app with no `auth` block (`-019` … `-030`)

DEC-1317: **on an app with no `auth` block, every read path admits a visitor exactly the rows the records API admits her.** A table's `rowLevelPermissions.read` rule is judged for the visitor as for any reader with no session: a rule naming no one (`status eq published`) applies as written, and a rule naming the signed-in person admits no row, since nobody can sign in to be that person. The same holds for the table's field read grants: a field kept to `authenticated` or to a list of roles reaches no visitor. The paths are the server-drawn lists (by children or by item template, at the top of a page or nested in another list's rows), a record page and a collection page (an excluded row answers `404`, as a missing one), a KPI's or a chart's first figure, the RSS feed, the sitemap, the search palette, the grid, gallery and board islands, the CSV export and the records API itself.

Three more paths follow the same rule (`-028` … `-030`):

- **Copied values.** A lookup copies a value from a related record. On a page, a lookup through a link to a record the related table's read rule excludes, or of a related field kept to signed-in readers, is left out, as the records API leaves it out: in a list, on a record page, in a collection page's title and description, in its previous and next links and in its RSS feed. The record itself is still drawn; only the copied value is gone.
- **Form choices and submitted links.** A hosted form's relationship choices, on its own page or embedded in another, are the rows the related table's read rule admits a visitor, and a submitted link to an excluded row is refused exactly as a link to a row that does not exist.
- **A value already taken.** A form names the field of a taken value only when the visitor may read that value: a value held by a row the read rule excludes, or kept in a field she may not read, gets the form's generic refusal, which names no field.

The only reader of such an app who reads past these rules is the operator console mounted into it, which answers to its host's sign-in.

A rollup or a count over a related table with a read rule still aggregates every related record, by design (see the relational fields article).

### `HEAD` answers as `GET` (unit contract)

`HEAD` on a records read a visitor may make (the list, a record, the figures) answers with the status and headers `GET` would, without the body (DEC-1540 Amendment A3 point 10).

### Implementation References

- **Middleware**: `src/presentation/api/middleware/auth.ts` — the `/api/tables/*` anonymous carve-out, beside `requireAuthOrGuestComment`'s guest-comment exemption, admits an anonymous GET on a table whose resolved `read` is `'all'` to the read handler, with a minimal anonymous principal so `enrichUserRole` / `validateTable` read consistent context. Writes and non-`all` tables answer 401.
- **Composition root**: `src/presentation/api/compose-api-routes.ts` — the `resolveApp` resolver threaded for the guest-comment exemption re-reads `app.tables[]` per request (DEC-024 live publish), so the per-table `read` grant is read fresh.
- **Figures read**: the same carve-out matches `GET /api/tables/:t/aggregate` (`-009` … `-013`); the aggregate handler applies the table's row rule and the field rules to whoever reaches it.

---

## Coverage Summary

| User Story                                  | Title                                                 | Spec Count | Status |
| ------------------------------------------- | ----------------------------------------------------- | ---------- | ------ |
| US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ | A `read: all` table is readable by anonymous visitors | 30         | ✅     |
| **Total**                                   |                                                       | **30**     |        |
