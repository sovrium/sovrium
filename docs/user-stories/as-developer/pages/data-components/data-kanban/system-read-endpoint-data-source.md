# Data Kanban — System Read-Endpoint Data Source

> **Feature Area**: Pages - Kanban Board Component (system data source)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/kanban/index.ts#kanbanFields` (composes `dataBoundFields`)
> **E2E Specs**: `specs/pages/data-components/data-kanban/system-read-endpoint-data-source.spec.ts`

---

## US-PAGES-DATA-COMPONENTS-DATA-KANBAN-SYSTEM-READ-ENDPOINT-DATA-SOURCE: System read-endpoint data source

**As a** developer,
**I want to** bind a `kanban` board to a named read endpoint instead of a declared database table,
**so that** I can render an operational, read-only board — a run history, an audit log, a metrics list — over an existing system endpoint without first modelling it as a `tables` entry.

### Overview

The `kanban` board normally groups records from a declared database table (`dataSource: { table, ... }`, cross-validated against `app.tables`). Like the rest of the list family, it also takes the `dataSource.system` rows binding (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE`). Because `kanban` composes the shared `dataBoundFields` (which carries the discriminated `DataSource ∪ { system: SystemSourceSchema }` union), a board can be fed its cards from a named read endpoint — any `/api/admin/*` or system read route — instead of a declared table.

When `dataSource.system` is present:

1. The board **fetches `system.endpoint`** (merging `system.query` static params with its own read params) instead of `/api/tables/:t/records`.
2. The `{ [rowsKey]: [...rows] }` response envelope is **normalized** to the board's records (total = `[totalKey]` when present, otherwise the rows length). The config `kanbanGroupBy` + `card` template render against those rows.
3. The `app.tables` field cross-validation is **skipped** — `kanbanGroupBy.field` and the `card` `$record.*` references describe the endpoint envelope shape, not a declared table.
4. Database-table-only writes are **gated OFF**: drag-to-persist (`drag.persistAction`) and any card create/edit affordance. The read-side column grouping (`kanbanGroupBy`) and card rendering stay ON.
5. The normal `{ table, ... }` DB-table binding is **completely unchanged**.

This is the same reusable platform capability as on `table`: any Sovrium app config can bind a kanban board to a system read endpoint.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: runs-board
    path: /runs-board
    components:
      - type: kanban
        # System read-endpoint binding — mutually exclusive with `table`.
        dataSource:
          system:
            endpoint: /api/admin/automations/runs # required — the read endpoint
            rowsKey: items # array key in the response envelope (default 'items')
            idKey: id # row id key (default 'id')
        # Group endpoint rows into columns by a field on the ENDPOINT envelope —
        # NOT an app.tables field, because cross-validation is skipped here.
        kanbanGroupBy:
          field: status
        card:
          children:
            - type: single-line-text
              element: h3
              props:
                className: text-sm font-medium
              content: '$record.automationName'
        emptyColumnMessage: Aucune exécution
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                              | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-KANBAN-SYSTEM-001        | A system-source kanban whose `kanbanGroupBy`/`card` fields are NOT app.tables fields boots successfully (field cross-validation is skipped)            | ✅     |
| APP-PAGES-KANBAN-SYSTEM-002        | With `dataSource.system`, the board fetches `system.endpoint` and never falls through to `/api/tables/:t/records`                                      | ✅     |
| APP-PAGES-KANBAN-SYSTEM-003        | The `{ items: [...] }` envelope is normalized to board cards; `total` falls back to rows length when `totalKey` is absent                              | ✅     |
| APP-PAGES-KANBAN-SYSTEM-004        | `kanbanGroupBy` columns + the `card` template render against endpoint rows (config drives rendering, not a table schema)                               | ✅     |
| APP-PAGES-KANBAN-SYSTEM-005        | `dataSource.system.query` static params are merged into the endpoint request                                                                           | ✅     |
| APP-PAGES-KANBAN-SYSTEM-006        | A system-source board offers no record-write affordances (drag-to-persist is gated off, no card create/edit)                                           | ✅     |
| APP-PAGES-KANBAN-SYSTEM-007        | A system-source board names no view: `view` beside `system` is refused when the config loads                                                           | ✅     |
| APP-PAGES-KANBAN-SYSTEM-008        | Column grouping is computed from the endpoint envelope client-side (read-side group op over system rows, never the records API)                        | ✅     |
| APP-PAGES-KANBAN-SYSTEM-009        | The existing `dataSource.table` binding still groups table rows into columns unchanged (discriminated-union regression)                                | ✅     |
| APP-PAGES-KANBAN-SYSTEM-REGRESSION | A system-source kanban validates, fetches its endpoint, normalizes the envelope into columns/cards, gates writes off, and leaves the DB binding intact | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                            | Spec file                                                                          |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| APP-PAGES-KANBAN-SYSTEM-001 .. -009 + -SYSTEM-REGRESSION | `specs/pages/data-components/data-kanban/system-read-endpoint-data-source.spec.ts` |

### Implementation References

- **Shared schema (lift point)**: `src/domain/models/app/pages/components/component-types/modules/data-bound.ts` → `dataBoundFields.dataSource` (the discriminated `DataSource ∪ { system: SystemSourceSchema }` union inherited by `kanban`)
- **System source shape**: `src/domain/models/app/pages/components/system-source.ts` → `SystemSourceSchema`
- **Component composition**: `src/domain/models/app/pages/components/component-types/data/kanban/index.ts` → `kanbanFields` (spreads `dataBoundFields`)
- **Same binding on a table**: `US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE` — `docs/user-stories/as-developer/pages/data-components/data-table.md`
- **Island fetch + normalization**: the kanban island branches on `dataSource.system`: it fetches `system.endpoint` (+ `system.query`), normalizes `{ [rowsKey]: [...] }` → records, group client-side, and gate drag-persist/writes OFF
