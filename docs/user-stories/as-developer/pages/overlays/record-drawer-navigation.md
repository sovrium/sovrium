# Record Drawer Navigation

> **Feature Area**: Pages - Overlay Components
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`
> **E2E Specs**: `specs/pages/overlays/record-drawer-navigation.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`navigation.siblings` steps through the opening list in its current order and filter, and the address follows. `navigation.fullPage` adds "Open full page". Previous and Next sit in the sheet's header, beside its title, with the record's place in the list ("2 of 3") under the title.

A drawer opened from its address (a shared link, a reload) is in the state a click on that row would give: its opening list is the list of the page's grid that opens it (the first such grid in page order that shows the record), so Previous, Next and the position are there as soon as that grid's rows are known (`-004`). A record the grid does not show (filtered out, or on a page not loaded) opens alone, with no steps and no position (`-005`).

The list a drawer walks is the list of the grid behind it. A list a click handed it earlier, or the grid of a page the reader has left in place, does not count once the drawer is reached by its address (`-006`, `-007`). The rows are the ones the grid already drew, so the list costs no read; a record beyond the rows the grid drew opens alone, as one it does not show.

---

## US-PAGES-OVERLAYS-RECORD-DRAWER-NAVIGATION: Record Drawer Navigation

**As a** developer using a record drawer,
**I want to** have Previous and Next through the list the drawer was opened from, and a link to the record's full page,
**so that** a reader works through a list without closing and reopening the drawer.

### Configuration

```yaml
pages:
  - name: orders
    path: /orders
    components:
      - type: sheet
        id: order-drawer
        dataSource: { table: orders }
        navigation:
          siblings: true
          fullPage: /orders/$record.id
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                    | Status |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DRAWER-NAVIGATION-001 | Step to the next and previous rows of the opening list, in its order and filter, with the address following                                                                                                                  | ✅     |
| APP-PAGES-DRAWER-NAVIGATION-002 | Link to the record’s full page from the drawer                                                                                                                                                                               | ✅     |
| APP-PAGES-DRAWER-NAVIGATION-003 | Previous and Next sit in the sheet header beside its title, which says where the record stands in the list (“2 of 3”)                                                                                                        | ✅     |
| APP-PAGES-DRAWER-NAVIGATION-004 | A drawer opened from its address (a link or a reload) steps through the list of the page's grid that opens it, in its order and filter, and says where the record stands in it, as a click on that row would                 | ✅     |
| APP-PAGES-DRAWER-NAVIGATION-005 | A drawer opened from its address on a record the grid does not show opens it with no steps and no position, and nothing fails                                                                                                | ✅     |
| APP-PAGES-DRAWER-NAVIGATION-006 | A drawer reached by its address after the reader clicked a row of another grid and closed it walks the grid now on screen, in its order and filter, and says where the record stands in it                                   | ✅     |
| APP-PAGES-DRAWER-NAVIGATION-007 | A reader who moves in place to another page holding the same drawer on the same record walks that page's grid, not the list of the page she left                                                                             | ✅     |
| APP-PAGES-DRAWER-NAVIGATION-008 | When a row of the grid that opened the drawer leaves that grid, by a change made elsewhere, the drawer stops counting it and Previous and Next no longer step to it; a change that keeps the row in the grid changes nothing | ✅     |
| APP-PAGES-DRAWER-NAVIGATION-009 | When the open record leaves the grid that opened the drawer, by a change made elsewhere, the drawer stays on it with no position, and Previous and Next lead to the rows on either side of where it stood                    | ✅     |
| APP-PAGES-DRAWER-NAVIGATION-010 | When the open record is deleted elsewhere, the drawer says it could not be found, and Previous and Next lead to the rows on either side of where it stood in the grid                                                        | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`
- **E2E Spec**: `specs/pages/overlays/record-drawer-navigation.spec.ts`

## Regression Tests

| Spec ID                                  | Workflow                                                               | Status |
| ---------------------------------------- | ---------------------------------------------------------------------- | ------ |
| `APP-PAGES-DRAWER-NAVIGATION-REGRESSION` | A reader walks through open orders in the drawer and opens one in full | `[x]`  |

---

## Coverage Summary

| User Story                                 | Title                    | Spec Count        | Status   |
| ------------------------------------------ | ------------------------ | ----------------- | -------- |
| US-PAGES-OVERLAYS-RECORD-DRAWER-NAVIGATION | Record Drawer Navigation | 10 + 1 regression | Complete |
