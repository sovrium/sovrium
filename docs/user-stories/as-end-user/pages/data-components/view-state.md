# Per-Reader View State

> **Feature Area**: Pages - Data components - The reader's own arrangement of a grid
> **Schema**: none. No option turns this on or off; it is how every `table` component behaves for a signed-in reader
> **API Routes**: `GET`, `PUT` and `DELETE /api/view-state/{key}` (wire contract `src/domain/models/api/tables/view-state.ts`)
> **E2E Specs**: `specs/pages/data-components/view-state.spec.ts`
> **Decision**: DEC-1623 and its Amendment A1 (the contract, the key, the kept shape, the privacy rules), under DEC-1620

## Context

A reader can regroup a grid, hide and resize its columns, change its row height, sort it by a header and pick a page size. A signed-in reader finds the grid as she left it, on any device, and the config only states where a grid starts. There is no configuration key for page sizes: the engine offers the sizes, and each reader's choice is hers.

What is kept, for one reader, one page and one grid: the columns shown and hidden, their order and widths, the row height (unless the author fixed it), the grouping, the sort and the page size. What is not: the grid's own filters, the search term, the view picked from a view switcher, the page she was on and the groups she folded. A lasting, shared filter is one of the table's `views[]`.

The same store keeps (DEC-1828) a `filter-bar`'s applied conditions, under the bar's own key (`<page path>#<bar id>`), as `{ filter: { combinator, conditions } }`: a bar draws every condition it applies as a chip on the page, so the reason a grid's filter is not kept, a filter the reader cannot see, does not hold for it. Its criteria are the bar's (`APP-DESIGN-SYSTEM-COMPONENT-FILTER-BAR-047` to `-053`, in `docs/user-stories/as-developer/design-system/component-types/data/filter-bar.md`).

A visitor without an account keeps her arrangement for the visit, and nothing is stored for her.

---

## US-PAGES-DATA-COMPONENTS-VIEW-STATE: A grid comes back as the reader left it

**As a** end user,
**I want to** find a grid arranged the way I left it, its columns, their order and width, its row height, grouping, sort and page size, when I come back to the page on any device,
**so that** I do not rebuild my working view every morning, and my colleagues keep theirs.

### Acceptance Criteria

| Spec ID            | Criterion                                                                                                                                                                                                                    | Status |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-VIEW-STATE-001 | GIVEN a signed-in reader who hides a column, sorts by a date and chooses 50 rows per page, WHEN she reloads the page, THEN the grid comes back exactly as she left it                                                        | ✅     |
| APP-VIEW-STATE-002 | GIVEN a signed-in reader who changes her grid three times in quick succession, WHEN half a second has passed after the last change, THEN one request has stored the whole arrangement                                        | ✅     |
| APP-VIEW-STATE-003 | GIVEN one reader's kept arrangement, WHEN another reader opens the same page, THEN he sees the author's arrangement, not hers                                                                                                | ✅     |
| APP-VIEW-STATE-004 | GIVEN a kept column order and width, WHEN the reader opens the page, THEN the page already shows her columns before any script runs, and no request asks for her arrangement                                                 | ✅     |
| APP-VIEW-STATE-005 | GIVEN a reader's kept arrangement, WHEN she chooses Reset view, THEN the grid returns to the author's arrangement and the kept one is forgotten                                                                              | ✅     |
| APP-VIEW-STATE-006 | GIVEN a kept arrangement naming a column the grid no longer draws, WHEN the page is opened, THEN the grid draws its remaining columns in her order and nothing fails                                                         | ✅     |
| APP-VIEW-STATE-007 | GIVEN a kept arrangement showing a column whose field the reader may not read, WHEN the page is opened, THEN that column is not drawn                                                                                        | ✅     |
| APP-VIEW-STATE-008 | GIVEN a search term the reader typed, WHEN she reloads the page, THEN the term is gone and was never stored, while her sort is kept                                                                                          | ✅     |
| APP-VIEW-STATE-009 | GIVEN a visitor without an account, WHEN he rearranges a grid and reloads, THEN the author's arrangement is back and nothing was sent for him                                                                                | ✅     |
| APP-VIEW-STATE-010 | GIVEN the arrangement routes, WHEN a request names a key the caller has no arrangement for, a grid the app does not have, or comes with no session, THEN it is answered 404, 404 and 401, never another reader's arrangement | ✅     |
| APP-VIEW-STATE-011 | GIVEN a kept arrangement, WHEN an arrangement larger than 16 KiB or outside the kept shape is sent, THEN it is refused with 413 or 400 and the kept one stays                                                                | ✅     |
| APP-VIEW-STATE-012 | GIVEN a reader with kept arrangements, WHEN she exports her account data, THEN each arrangement is in the export, and WHEN her account is erased, THEN none is left                                                          | ✅     |
| APP-VIEW-STATE-013 | GIVEN a reader let onto a page only by a role she holds through an assignment to a record, WHEN she rearranges its grid and reloads, THEN her arrangement is kept, while a reader without that role is answered 404          | ✅     |
| APP-VIEW-STATE-014 | GIVEN a kept arrangement, WHEN an arrangement larger than 16 KiB is sent without announcing its size, THEN it is refused with 413 and the kept one stays, while a smaller one sent the same way is kept                      | ✅     |
| APP-VIEW-STATE-015 | GIVEN a reader who hid a column of a grid that opens on its table's default view, WHEN she reloads the page, THEN the column stays hidden and her kept arrangement still says so                                             | ✅     |
| APP-VIEW-STATE-016 | GIVEN a reader who keeps no arrangement of a grid, WHEN she opens its page, even on a default view showing only some columns, THEN nothing is stored for her                                                                 | ✅     |

### Implementation References

- **Decision**: DEC-1623 and Amendment A1 in `docs/user-stories/decisions.md`
- **Neighbours**: the per-reader stores of favourites and recent items (`src/infrastructure/database/drizzle/schema/favorites.ts`) and the account export and erasure coverage (`src/infrastructure/database/account-purge-export-coverage.ts`)
- **Related**: `US-PAGES-DATA-COMPONENTS-RUNTIME-VIEWS` (the header sort, kept here for a signed-in reader), `APP-PAGES-DATATABLE-130` (the bottom bar's Group by, Hide fields and Row height, kept across a reload and undone by Reset view)
