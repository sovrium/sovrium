# Data Gallery — System Read-Endpoint Data Source

> **Feature Area**: Pages - Gallery / Card Grid Component (system data source)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/gallery/index.ts#galleryFields` (composes `dataBoundFields`)
> **E2E Specs**: `specs/pages/data-components/data-gallery/system-read-endpoint-data-source.spec.ts`

---

## US-PAGES-DATA-COMPONENTS-DATA-GALLERY-SYSTEM-READ-ENDPOINT-DATA-SOURCE: System read-endpoint data source

**As a** developer,
**I want to** bind a `gallery` to a named read endpoint instead of a declared database table,
**so that** I can render an operational, read-only card grid — a run history, an audit log, a metrics list — over an existing system endpoint without first modelling it as a `tables` entry.

### Overview

The `gallery` component normally renders records from a declared database table (`dataSource: { table, ... }`, cross-validated against `app.tables`) as a responsive card grid. Like the rest of the list family, it also takes the `dataSource.system` rows binding (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE`): it composes the shared `dataBoundFields`, which carries the discriminated `DataSource ∪ { system: SystemSourceSchema }` union, so a gallery can render cards from a named read endpoint — any `/api/admin/*` or system read route — instead of a declared table.

When `dataSource.system` is present:

1. The gallery **fetches `system.endpoint`** (merging `system.query` static params with its own read params) instead of `/api/tables/:t/records`.
2. The `{ [rowsKey]: [...rows] }` response envelope is **normalized** to the gallery's cards (total = `[totalKey]` when present, otherwise the rows length). The config `galleryCard` template renders against those rows.
3. The `app.tables` field cross-validation is **skipped** — the `galleryCard` `$record.*` references describe the endpoint envelope shape, not a declared table.
4. Database-table-only writes are **gated OFF**: there is no create/edit/delete affordance. Read-side pagination (`loadMore`/`numbered`/`infinite`) and card rendering stay ON.
5. The normal `{ table, ... }` DB-table binding is **completely unchanged**.

This is the same reusable platform capability as on `table`: any Sovrium app config can bind a gallery to a system read endpoint.

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: runs-gallery
    path: /runs-gallery
    components:
      - type: gallery
        # System read-endpoint binding — mutually exclusive with `table`.
        dataSource:
          system:
            endpoint: /api/admin/automations/runs # required — the read endpoint
            rowsKey: items # array key in the response envelope (default 'items')
            idKey: id # row id key (default 'id')
        # Card template renders fields from the ENDPOINT envelope — NOT app.tables
        # fields, because cross-validation is skipped here.
        galleryCard:
          children:
            - type: single-line-text
              element: h3
              content: '$record.automationName'
            - type: single-line-text
              element: p
              props:
                className: text-gray-500
              content: '$record.status'
        emptyMessage: Aucune exécution
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                         | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-GALLERY-SYSTEM-001        | A system-source gallery whose `galleryCard` fields are NOT app.tables fields boots successfully (field cross-validation is skipped)               | ✅     |
| APP-PAGES-GALLERY-SYSTEM-002        | With `dataSource.system`, the gallery fetches `system.endpoint` and never falls through to `/api/tables/:t/records`                               | ✅     |
| APP-PAGES-GALLERY-SYSTEM-003        | The `{ items: [...] }` envelope is normalized to gallery cards; `total` falls back to rows length when `totalKey` is absent                       | ✅     |
| APP-PAGES-GALLERY-SYSTEM-004        | The `galleryCard` template renders against endpoint rows (config drives rendering, not a table schema)                                            | ✅     |
| APP-PAGES-GALLERY-SYSTEM-005        | `dataSource.system.query` static params are merged into the endpoint request                                                                      | ✅     |
| APP-PAGES-GALLERY-SYSTEM-006        | A system-source gallery offers no record-write affordances (no create/edit/delete)                                                                | ✅     |
| APP-PAGES-GALLERY-SYSTEM-007        | A system-source gallery names no view: `view` beside `system` is refused when the config loads                                                    | ✅     |
| APP-PAGES-GALLERY-SYSTEM-008        | Pagination (`loadMore`/`numbered`/`infinite`) stays ON for a system source, a read-side control that re-reads the endpoint, never the records API | ✅     |
| APP-PAGES-GALLERY-SYSTEM-009        | The existing `dataSource.table` binding still renders table rows as cards unchanged (discriminated-union regression)                              | ✅     |
| APP-PAGES-GALLERY-SYSTEM-REGRESSION | A system-source gallery validates, fetches its endpoint, normalizes the envelope into cards, gates writes off, keeps pagination, leaves DB intact | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                             | Spec file                                                                           |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| APP-PAGES-GALLERY-SYSTEM-001 .. -009 + -SYSTEM-REGRESSION | `specs/pages/data-components/data-gallery/system-read-endpoint-data-source.spec.ts` |

### Implementation References

- **Shared schema (lift point)**: `src/domain/models/app/pages/components/component-types/modules/data-bound.ts` → `dataBoundFields.dataSource` (the discriminated `DataSource ∪ { system: SystemSourceSchema }` union inherited by `gallery`)
- **System source shape**: `src/domain/models/app/pages/components/system-source.ts` → `SystemSourceSchema`
- **Component composition**: `src/domain/models/app/pages/components/component-types/data/gallery/index.ts` → `galleryFields` (spreads `dataBoundFields`)
- **Same binding on a table**: `US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE` — `docs/user-stories/as-developer/pages/data-components/data-table.md`
- **Island fetch + normalization**: the gallery island branches on `dataSource.system`: it fetches `system.endpoint` (+ `system.query`), normalizes `{ [rowsKey]: [...] }` → cards, renders `galleryCard`, and gates writes OFF
