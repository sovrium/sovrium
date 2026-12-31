# US-ADMIN-DASHBOARD-DATA-USERS-ACCESS: Access views — who may see which scoped records

> **Feature Area**: Native Admin Dashboard — read-only views of the grants an app's `auth.scopeTables` decide reads by
> **Schemas**:
>
> - Config reference — `src/admin/config/pages/data/users-account.ts` (the account page `/users/:id`, which carries the Access section)
> - Config reference — `src/admin/config/pages/data/tables.ts` (`recordDrawer` and its Access tab, addressed `/records/:table?record=:id&tab=access`)
>
> **API Routes**: reads only — the records listing of the `user_access` grant table, narrowed by `?user_email=` (from the account) or by `?table_slug=&record_id=` (from the record)
> **E2E Specs**: `specs/admin/dashboard/data-users-access.spec.ts`

## Overview

`US-ADMIN-DASHBOARD-AUTH-ENDUSERS` owns the Users directory and the account page (`/users/:id`). This story owns something those surfaces carry for an app that scopes reads by grants: a way to READ who may see which
scoped records, from either end.

The record view is a tab of the record drawer; the address `/tables/:table/access/:record` answers 301 to it. The account view is a section of the account's page.

## US-ADMIN-DASHBOARD-DATA-USERS-ACCESS: Read who may see which scoped records

**As a** business admin operating a Sovrium instance,
**I want to** read an account's grants from its page and a record's holders from the record's drawer,
**so that** I can answer "who can see this?" from the console without querying the
database — while every grant is still made and revoked where it belongs.

### Access — who may see which scoped records

An app that declares `auth.scopeTables` decides some reads by grants: one
account, some records of one scope table, one role. Grants are created, changed
and revoked through the API, the seed and automations; the console shows them
and never changes one (ADR-022), so neither view carries a control, and each
says where a grant IS changed.

- **From the account** — the account page carries an Access section. It reads `GET /api/tables/user_access/records?user_email=<address>`. Each row is one
  grant: its table, its records by label, its role, and when it was granted.
- **From the record** — the record drawer of `/records/<table>` has an Access
  tab, addressed `/records/<table>?record=<record>&tab=access`, which reads
  `?table_slug=<table>&record_id=<record>` and lists each account by name,
  address and role.

Both read the listing's readable fields (`user_email`, `user_name`,
`record_labels`, `US-TABLES-PERMISSIONS-USER-ACCESS-JUNCTION`, -021 / -022), so
the operator reads names rather than ids. On an app that declares no scope
tables the listing answers an empty list (-023), so the account section reads
its empty state rather than an error.

The drawer's Access tab is offered on the records of a scope table only
(-052). The records explorer is one page written for every table, so the tab
carries `declares: auth.scopeTables`, answered against the table the drawer is
bound to once `$param.table` has resolved: a scope table's record offers it, any
other table's record does not, and the tab is absent from the drawer rather than drawn disabled. The config lives in
`src/admin/config/pages/data/tables.ts` (`recordDrawer`).

`-REGRESSION-7` is a parallel regression sibling of the directory story's
`-REGRESSION` .. `-REGRESSION-6`, and keeps that spelling so the split-regression
convention still reads it as one family.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Status |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-DATA-USERS-049          | On an app that declares scope tables, the account page (`/users/<email>`) carries a `region "Access"` listing the account's grants — read by its address through `GET /api/tables/user_access/records?user_email=` — one row per grant under the columns Table, Records, Role and Granted, the records named by their label, never by their generated id; nothing in the region changes a grant, and its one link, `Organisation › Reach`, leads to `/_admin/organisation?tab=reach`, where every path to a table is drawn together | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-050          | An account holding no grant reads "No access granted yet" in its page's Access region; a non-administrator receives 404 for the account's address and for the listing it reads                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-051          | The record drawer of `/records/<table>` has an **Access** tab whose `region "Who has access"` lists each account granted that record by name, address and role, read through `?table_slug=&record_id=`; selecting it addresses `/records/<table>?record=<id>&tab=access`, and that address opens the drawer already on the tab; an account whose grant names other records only is not listed; a record nobody holds reads "Nobody has been granted access to this record"; a non-administrator receives 404 at the same address    | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-REGRESSION-7 | An operator reads who may see which scoped records — from the account and from the record — finds the empty states, is offered no way to change a grant, and a non-administrator reaches neither view                                                                                                                                                                                                                                                                                                                               | ⏳     |
| ADMIN-DASHBOARD-DATA-USERS-052          | On an app with one scope table and one table that is not, the record drawer offers the Access tab on a record of the scope table and no Access tab on a record of the other table, whose drawer otherwise opens on that record unchanged                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-056          | An operator on the console's read-only tier who opens an account's page sees the account and no Access section, and the page asks for no grants listing — the section and its read are drawn only for an account administrator, the one reader that listing answers; an administrator opening the same page still sees the section                                                                                                                                                                                                  | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                | Spec file                                         |
| ------------------------------------------------------------ | ------------------------------------------------- |
| ADMIN-DASHBOARD-DATA-USERS-049 .. -052, -056 + -REGRESSION-7 | `specs/admin/dashboard/data-users-access.spec.ts` |

### Implementation References

- **Account view**: `src/admin/config/pages/data/users-account.ts` (the Access section of the account page, `/users/:id`)
- **Record view**: `src/admin/config/pages/data/tables.ts` (`recordDrawer` — its Access tab and that tab's `declares: auth.scopeTables` gate)
- **Copy**: `src/admin/config/i18n/data.ts`

## Out of scope

- **Creating, changing or revoking a grant from the console.** Grants are made through the API, the seed and automations; the console is a read-only operational console (ADR-022).
- **The directory, the account page and their row gestures** — `US-ADMIN-DASHBOARD-AUTH-ENDUSERS`.
- **The grant model itself** (the `user_access` table, its readable fields, its empty answer on an app without scope tables) — `US-TABLES-PERMISSIONS-USER-ACCESS-JUNCTION`.

## Dependencies

- `US-ADMIN-DASHBOARD-AUTH-ENDUSERS` — owns the account page, which the Access section is drawn in.
- `US-TABLES-PERMISSIONS-USER-ACCESS-JUNCTION` — owns the `user_access` listing both views read.
