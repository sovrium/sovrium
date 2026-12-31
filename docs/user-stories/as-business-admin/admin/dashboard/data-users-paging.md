# US-ADMIN-DASHBOARD-DATA-USERS-PAGING: Directory bounded read — paging, sorting and CSV export

> **Feature Area**: Native Admin Dashboard — the `GET /api/admin/users` query-parameter contract
> **Schemas** (presentation-layer):
>
> - Response — `src/domain/models/api/admin/users/directory.ts` (`adminUsersDirectoryResponseSchema`)
> - Handler — `src/presentation/api/admin/users-routes.ts` (the directory read)
> - Config reference — `src/admin/config/pages/data/users.ts` (`/users`; declares `pagination: { pageSize: 25 }` and `toolbar: { search, export, sort }`)
>
> **API Routes**: `GET /api/admin/users?page=&limit=&sort=&format=csv`
> **E2E Specs**: `specs/admin/dashboard/data-users-paging.spec.ts`

## Overview

`US-ADMIN-DASHBOARD-AUTH-ENDUSERS` owns the Users directory as a **surface** and as an **identity contract**
(who may read it, and what a row carries). This story owns something orthogonal:
whether the directory read is **bounded, orderable, and exportable** — the query parameters the grid sends and the endpoint honours.

### Why this is its own story

The source story owns the surface and the identity contract; this one owns the bounds of the read. Every spec here seeds **30 accounts** (`seedDirectoryAccounts`, written directly into the auth table, past the sign-up rate limit), because a page size of 25 is indistinguishable from no paging below 26 rows, and the export specs read the RESPONSE rather than the request URL.

## US-ADMIN-DASHBOARD-DATA-USERS-PAGING: Bound, order and export the Users directory

**As a** business admin operating a Sovrium instance,
**I want to** page, sort and export the Users directory, **so that** the console keeps telling the truth about the account population once
it grows past one screen — and an export lands as a file rather than dropping me
onto raw JSON.

### Acceptance Criteria

| Spec ID                                                                          | Criterion                                                                                                                                                                 | Status |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-DATA-USERS-026                                                   | `GET /api/admin/users` honours `?page` and `?limit`: a page carries at most `limit` rows and page 2 is a disjoint slice                                                   | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-027                                                   | The directory pager never claims a range it did not paint: above one page the grid renders at most `pageSize` rows and Next repaints them                                 | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-028                                                   | `?format=csv` answers `text/csv` with a `Content-Disposition` attachment filename and a header row, so the browser downloads a file and the operator stays in the console | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-029                                                   | `?sort=email:desc`, the `field:direction` spelling the grid emits, reverses the row order                                                                                 | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-REGRESSION-3                                          | An operator pages through a directory larger than one page, sorts it, and exports it as a real CSV download                                                               | ✅     |
| `-REGRESSION-3` is a parallel regression sibling of the source story's           |
| `-REGRESSION` / `-REGRESSION-2`, and keeps that spelling so the split-regression |
| convention (and the collective step-coverage check) still reads it as one.       |

### E2E spec ID → file mapping

| Spec ID range                                          | Spec file                                         |
| ------------------------------------------------------ | ------------------------------------------------- |
| ADMIN-DASHBOARD-DATA-USERS-026 .. -029 + -REGRESSION-3 | `specs/admin/dashboard/data-users-paging.spec.ts` |

### Implementation References

- **Handler**: `src/presentation/api/admin/users-routes.ts` (the directory read — `page` / `limit` / `sort` / `format` alongside `q`)
- **Shared list semantics**: `src/domain/models/api/search-term.ts` (the trimmed / 200-char / case-insensitive contract `q` follows)
- **Surface declaration**: `src/admin/config/pages/data/users.ts` (`pagination.pageSize`)
- **Client**: `src/presentation/islands/data-table/island/use-table.ts` (`manualPagination` / `manualSorting`), `src/presentation/islands/hooks/use-records-query.ts` (`buildSortParam` — the `field:direction` spelling); the export is a page button
- **Spec fixture**: `specs/fixtures/auth-accounts.ts` (`seedDirectoryAccounts` — seeds past the sign-up rate limit)

## Out of scope

- **A cursor envelope.** Bounding the read here means honouring `page` / `limit` on the existing `{ users: [...] }` shape. A cursor envelope is a separate matter: `buildSystemQueryString` sends `page`, never `cursor`, and no consumer reads `nextCursor`, so a cursor envelope would arrive with nothing able to walk it.
- **The directory surface and its row gestures** — `US-ADMIN-DASHBOARD-AUTH-ENDUSERS`.
- **Server-side search (`?q=`)** — also `US-ADMIN-DASHBOARD-AUTH-ENDUSERS`; this story adds parameters beside it, and does not restate its contract.

## Dependencies

- `US-ADMIN-DASHBOARD-AUTH-ENDUSERS` — owns `GET /api/admin/users` itself (the admin-tier gate, the row projection, and `?q=`).
