# Data Calendar — System Read-Endpoint Data Source

> **Feature Area**: Pages - Calendar Component (system data source)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/calendar/index.ts#calendarFields` (composes `dataBoundFields`)
> **E2E Specs**: `specs/pages/data-components/data-calendar/system-read-endpoint-data-source.spec.ts`

---

## US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-SYSTEM-READ-ENDPOINT-DATA-SOURCE: System read-endpoint data source

**As a** developer,
**I want to** bind a `calendar` to a named read endpoint instead of a declared database table,
**so that** I can plot operational, read-only events — a run history, an audit log, a metrics list — over an existing system endpoint without first modelling it as a `tables` entry.

### Overview

The `calendar` component normally positions records from a declared database table (`dataSource: { table, ... }`, cross-validated against `app.tables`) on a date grid. The `table` `dataSource.system` rows binding (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE`) applies to the whole list family. Because `calendar` composes the shared `dataBoundFields` (which carries the discriminated `DataSource ∪ { system: SystemSourceSchema }` union), a calendar can plot events from a named read endpoint — any `/api/admin/*` or system read route — instead of a declared table.

When `dataSource.system` is present:

1. The calendar **fetches `system.endpoint`** (merging `system.query` static params with its own read params) instead of `/api/tables/:t/records`.
2. The `{ [rowsKey]: [...rows] }` response envelope is **normalized** to the calendar's events (total = `[totalKey]` when present, otherwise the rows length). The config `dateField` + `labelField` position and label each event against those rows.
3. The `app.tables` field cross-validation is **skipped** — `dateField`/`labelField` describe the endpoint envelope shape, not a declared table.
4. Database-table-only writes are **gated OFF**: drag-to-reschedule (`dateField` write-back), `calendarInteraction.onDateClick` create, and any event edit affordance. Read-side view switching (month/week/day) and event rendering stay ON.
5. The normal `{ table, ... }` DB-table binding is **completely unchanged**.

This is a reusable platform capability: any Sovrium app config can bind a calendar to a system read endpoint.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: runs-calendar
    path: /runs-calendar
    components:
      - type: event-calendar
        # System read-endpoint binding — mutually exclusive with `table`.
        dataSource:
          system:
            endpoint: /api/admin/automations/runs # required — the read endpoint
            rowsKey: items # array key in the response envelope (default 'items')
            idKey: id # row id key (default 'id')
        # Position + label events from fields on the ENDPOINT envelope — NOT
        # app.tables fields, because cross-validation is skipped here.
        dateField: startedAt
        labelField: automationName
        defaultView: month
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                               | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CALENDAR-SYSTEM-001        | A system-source calendar whose `dateField`/`labelField` are NOT app.tables fields boots successfully (field cross-validation is skipped)                | ✅     |
| APP-PAGES-CALENDAR-SYSTEM-002        | With `dataSource.system`, the calendar fetches `system.endpoint` and never falls through to `/api/tables/:t/records`                                    | ✅     |
| APP-PAGES-CALENDAR-SYSTEM-003        | The `{ items: [...] }` envelope is normalized to calendar events; `total` falls back to rows length when `totalKey` is absent                           | ✅     |
| APP-PAGES-CALENDAR-SYSTEM-004        | `dateField` positions and `labelField` labels each event against endpoint rows (config drives rendering, not a table schema)                            | ✅     |
| APP-PAGES-CALENDAR-SYSTEM-005        | `dataSource.system.query` static params are merged into the endpoint request                                                                            | ✅     |
| APP-PAGES-CALENDAR-SYSTEM-006        | A system-source calendar offers no record-write affordances (no drag-to-reschedule, no `onDateClick` create, no event edit)                             | ✅     |
| APP-PAGES-CALENDAR-SYSTEM-007        | A system-source calendar names no view: `view` beside `system` is refused when the config loads                                                         | ✅     |
| APP-PAGES-CALENDAR-SYSTEM-008        | View switching (month/week/day) stays ON for a system source, a read-side control that re-reads the endpoint, never the records API                     | ✅     |
| APP-PAGES-CALENDAR-SYSTEM-009        | The existing `dataSource.table` binding still positions table rows on the date grid unchanged (discriminated-union regression)                          | ✅     |
| APP-PAGES-CALENDAR-SYSTEM-REGRESSION | A system-source calendar validates, fetches its endpoint, normalizes the envelope into events, gates writes off, keeps view switching, leaves DB intact | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                              | Spec file                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| APP-PAGES-CALENDAR-SYSTEM-001 .. -009 + -SYSTEM-REGRESSION | `specs/pages/data-components/data-calendar/system-read-endpoint-data-source.spec.ts` |

### Implementation References

- **Shared schema (lift point)**: `src/domain/models/app/pages/components/component-types/modules/data-bound.ts` → `dataBoundFields.dataSource` (the discriminated `DataSource ∪ { system: SystemSourceSchema }` union inherited by `calendar`)
- **System source shape**: `src/domain/models/app/pages/components/system-source.ts` → `SystemSourceSchema`
- **Component composition**: `src/domain/models/app/pages/components/component-types/data/calendar/index.ts` → `calendarFields` (spreads `dataBoundFields`)
- **Same binding on a table**: `US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE` — `docs/user-stories/as-developer/pages/data-components/data-table.md`
- **Island fetch + normalization**: the calendar island branches on `dataSource.system`: it fetches `system.endpoint` (+ `system.query`), normalizes `{ [rowsKey]: [...] }` → events, positions them via `dateField`, and offers no reschedule, create or write
