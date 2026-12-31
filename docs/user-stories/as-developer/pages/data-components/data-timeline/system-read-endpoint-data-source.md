# Data Timeline — System Read-Endpoint Data Source

> **Feature Area**: Pages - Timeline / Gantt Component (system data source)
> **Schema**: `src/domain/models/app/pages/components/component-types/display/timeline/index.ts#timelineFields` (composes `dataBoundFields`)
> **E2E Specs**: `specs/pages/data-components/data-timeline/system-read-endpoint-data-source.spec.ts`

---

## US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-SYSTEM-READ-ENDPOINT-DATA-SOURCE: System read-endpoint data source

**As a** developer,
**I want to** bind a record-bound `timeline` to a named read endpoint instead of a declared database table,
**so that** I can plot operational, read-only entries — a run history, an audit log, a metrics list — over an existing system endpoint without first modelling it as a `tables` entry.

### Overview

A record-bound `timeline` normally plots records from a declared database table (`dataSource: { table, ... }`, cross-validated against `app.tables`) as horizontal bars on a time axis. Like the rest of the list family, it also takes the `dataSource.system` rows binding (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE`). Because `timeline` composes the shared `dataBoundFields` (which carries the discriminated `DataSource ∪ { system: SystemSourceSchema }` union), a timeline can plot entries from a named read endpoint — any `/api/admin/*` or system read route — instead of a declared table.

> **The type is `timeline`**, whose `dataSource` decides the shape: with a binding it is the record-bound Gantt described here; without one it is the structural rail of authored children. Declaring both `children` and `dataSource` is refused (see `US-CLI-CONFIG-VALIDATION`, `CLI-VALIDATE-032`). The `data-island` marker is `timeline`; `data-component` / `data-component-type` are `data-timeline`, because they name the rendered surface rather than the config type.

When `dataSource.system` is present:

1. The timeline **fetches `system.endpoint`** (merging `system.query` static params with its own read params) instead of `/api/tables/:t/records`.
2. The `{ [rowsKey]: [...rows] }` response envelope is **normalized** to the timeline's entries (total = `[totalKey]` when present, otherwise the rows length). The `props.startField` + `props.labelField` position and label each bar against those rows.
3. The `app.tables` field cross-validation is **skipped** — `props.startField`/`props.labelField` describe the endpoint envelope shape, not a declared table.
4. Database-table-only writes are **gated OFF**: drag-to-reschedule and resize-to-change-duration. The read-side time axis and zoom stay ON.
5. The normal `{ table, ... }` DB-table binding is **completely unchanged**.

This is the same reusable platform capability as on `table`: any Sovrium app config can bind a timeline to a system read endpoint.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: runs-timeline
    path: /runs-timeline
    components:
      - type: timeline
        # System read-endpoint binding — mutually exclusive with `table`.
        dataSource:
          system:
            endpoint: /api/admin/automations/runs # required — the read endpoint
            rowsKey: items # array key in the response envelope (default 'items')
            idKey: id # row id key (default 'id')
        # The timeline display config lives in `props` — it references fields on
        # the ENDPOINT envelope, NOT app.tables fields (cross-validation skipped).
        props:
          startField: startedAt
          labelField: automationName
          defaultZoom: month
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-TIMELINE-SYSTEM-001        | A system-source timeline whose `props.startField`/`props.labelField` are NOT app.tables fields boots successfully (field cross-validation is skipped)    | ✅     |
| APP-PAGES-TIMELINE-SYSTEM-002        | With `dataSource.system`, the timeline fetches `system.endpoint` and never falls through to `/api/tables/:t/records`                                     | ✅     |
| APP-PAGES-TIMELINE-SYSTEM-003        | The `{ items: [...] }` envelope is normalized to timeline entries; `total` falls back to rows length when `totalKey` is absent                           | ✅     |
| APP-PAGES-TIMELINE-SYSTEM-004        | `props.startField` positions and `props.labelField` labels each bar against endpoint rows (config drives rendering, not a table schema)                  | ✅     |
| APP-PAGES-TIMELINE-SYSTEM-005        | `dataSource.system.query` static params are merged into the endpoint request                                                                             | ✅     |
| APP-PAGES-TIMELINE-SYSTEM-006        | A system-source timeline offers no record-write affordances (no drag-to-reschedule, no resize-to-change-duration)                                        | ✅     |
| APP-PAGES-TIMELINE-SYSTEM-007        | A system-source timeline names no view: `view` beside `system` is refused when the config loads                                                          | ✅     |
| APP-PAGES-TIMELINE-SYSTEM-008        | The time axis / zoom is computed from the endpoint envelope client-side (read-side op over system rows, never the records API)                           | ✅     |
| APP-PAGES-TIMELINE-SYSTEM-009        | The existing `dataSource.table` binding still plots table rows as bars unchanged (discriminated-union regression)                                        | ✅     |
| APP-PAGES-TIMELINE-SYSTEM-REGRESSION | A system-source timeline validates, fetches its endpoint, normalizes the envelope into bars, gates writes off, keeps the time axis, leaves the DB intact | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                              | Spec file                                                                            |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| APP-PAGES-TIMELINE-SYSTEM-001 .. -009 + -SYSTEM-REGRESSION | `specs/pages/data-components/data-timeline/system-read-endpoint-data-source.spec.ts` |

### Implementation References

- **Shared schema (lift point)**: `src/domain/models/app/pages/components/component-types/modules/data-bound.ts` → `dataBoundFields.dataSource` (the discriminated `DataSource ∪ { system: SystemSourceSchema }` union inherited by `timeline`)
- **System source shape**: `src/domain/models/app/pages/components/system-source.ts` → `SystemSourceSchema`
- **Component composition**: `src/domain/models/app/pages/components/component-types/display/timeline/index.ts` → `timelineFields` (spreads `dataBoundFields`)
- **Same binding on a table**: `US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE` — `docs/user-stories/as-developer/pages/data-components/data-table.md`
- **Island fetch + normalization**: the timeline island branches on `dataSource.system`: it fetches `system.endpoint` (+ `system.query`), normalizes `{ [rowsKey]: [...] }` → entries, position via `props.startField`, and gate reschedule/resize/writes OFF
