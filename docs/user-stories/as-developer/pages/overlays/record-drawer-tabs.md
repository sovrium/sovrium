# Record Drawer Tabs

> **Feature Area**: Pages - Overlay Components
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`, `src/domain/models/app/tables/comments.ts`
> **E2E Specs**: `specs/pages/overlays/record-drawer-tabs.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

Part of the generic record drawer: a sheet bound to a table that declares no `recordFields`, no `title` and no `related`, the drawer the operator console mounts for every table and the one any page gets by naming a table. Its siblings are `record-drawer-typed-controls.md`, `record-drawer-chrome.md`, `record-drawer-tabs.md` and `record-drawer-create.md`.

---

## US-PAGES-OVERLAYS-RECORD-DRAWER-TABS: Record Drawer Tabs

**As a** developer giving a table a record drawer,
**I want to** have the drawer reach the record’s history, comments and access through tabs, each named in the address,
**so that** a reader sees who changed a record and what, discusses it, and checks who holds it, from the record itself.

### Configuration

```yaml
pages:
  - name: quotes
    path: /quotes
    components:
      - type: button
        content: New quote
        action: { action: openSheet, component: quote-drawer }
      - type: table
        dataSource: { table: quotes }
        onRowClick: { action: openSheet, component: quote-drawer }
      - type: sheet
        id: quote-drawer
        dataSource: { table: quotes }
```

### Behaviour

- The drawer opens on Details. Activity is offered to a signed-in reader and reads the record's history when it opens, newest first. Comments is offered when the table declares `comments`, and holds the record's thread. Access is offered when the table is listed in `auth.scopeTables` and the reader is an admin, and lists, read-only, the accounts granted the record.
- `&tab=` in the address names the tab, and an address naming a tab opens on it.
- On a page whose `query` declares its own `tab`, the address belongs to the page first: the sheet never writes, rewrites or deletes the page's `tab`, and names its own open tab `drawerTab` instead. On every other page it keeps naming it `tab`, so the links already shared keep opening on the same tab.
- A tab whose read would be refused is not drawn, so opening a drawer never fires a refused request.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                           | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-DRAWER-TAB-001        | The drawer opens on Details, a chosen tab is named in the address, and an address naming a tab opens on it                                                                                          | ✅     |
| APP-PAGES-RECORD-DRAWER-TAB-002        | Activity reads the record's history only when opened, says it is loading, then lists each change newest first with who made it                                                                      | ✅     |
| APP-PAGES-RECORD-DRAWER-TAB-003        | A visitor who is not signed in is shown no Activity tab, and nothing asks for a history that would be refused                                                                                       | ✅     |
| APP-PAGES-RECORD-DRAWER-TAB-004        | A table that declares comments has a Comments tab holding the record's thread, and a table that does not has none                                                                                   | ✅     |
| APP-PAGES-RECORD-DRAWER-TAB-005        | On a scope table, an admin's drawer has an Access tab listing, read-only, the accounts granted the record by name, address and role                                                                 | ✅     |
| APP-PAGES-RECORD-DRAWER-TAB-006        | There is no Access tab on a table outside `auth.scopeTables`, nor for a reader who is not an admin                                                                                                  | ✅     |
| APP-PAGES-RECORD-DRAWER-TAB-007        | The footer's Save is offered on the Details tab only: the Activity and Access tabs, which read and never write, carry no footer button, and going back to Details brings Save back                  | ✅     |
| APP-PAGES-RECORD-DRAWER-TAB-008        | On a page that declares its own `tab` in its query, opening a record sheet, stepping to the next record and saving keep the page's `tab` in the address                                             | ✅     |
| APP-PAGES-RECORD-DRAWER-TAB-009        | On a page that declares its own `tab`, saving from the sheet closes it and keeps the page's `tab` in the address, so a whole-page refresh draws the same tab showing the saved value                | ✅     |
| APP-PAGES-RECORD-DRAWER-TAB-010        | On a page that declares its own `tab`, the sheet names its own open tab `drawerTab` beside the page's `tab`, and that address reopens both; on a page that does not, the sheet still names it `tab` | ✅     |
| APP-PAGES-RECORD-DRAWER-TAB-REGRESSION | A planner reads a quote's history and comments from its drawer, and an admin reads who holds a client project                                                                                       | ✅     |

### Implementation Notes

- **The Access tab's rule** is the test `declares: auth.scopeTables` answers for a footer button, plus the admin reader, the only one `GET /api/tables/user_access/records` answers. Its words are the console's Access view's (`ADMIN-DASHBOARD-DATA-USERS-051`) (DEC-613).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`, `src/domain/models/app/tables/comments.ts`
- **E2E Spec**: `specs/pages/overlays/record-drawer-tabs.spec.ts`

---

## Coverage Summary

| User Story                           | Title              | Spec Count        | Status   |
| ------------------------------------ | ------------------ | ----------------- | -------- |
| US-PAGES-OVERLAYS-RECORD-DRAWER-TABS | Record Drawer Tabs | 10 + 1 regression | Complete |
