# US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER: Record-detail/edit drawer specialization for the table

> **Feature Area**: Native Admin Dashboard — the record detail/edit drawer of the Records grid
> **Schemas** :
>
> - Domain (base) — `src/domain/models/app/pages/components/component-types/overlays/drawer.ts` (the generic `drawer` component-type)
> - Domain (trigger) — `table.onRowClick: { action: 'openDrawer', component }`; the grid emits `sovrium:open-drawer`
> - Domain (record binding) — the record-detail/edit shape on `drawer` itself: a `dataSource` makes a drawer record-bound (fetch record → auto-generated editable form from the table schema → save via record CRUD)
> - Presentation (consumer) — the console's own config: the Records grid opens this drawer on row click
>
> **API Routes**: the record CRUD — `GET/PATCH /api/tables/:t/records/:id` (+ `/history`)
> **E2E Specs**: `specs/admin/console/dashboard/component-record-drawer.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

The Records page is an Airtable-grade data grid (`table` over the record CRUD API). Airtable's signature interaction is to click a row and open a **record detail panel** where you read and edit every field.

The generic `drawer` component-type (`component-types/overlays/drawer.ts`) and `table.onRowClick: { action: 'openDrawer', component }` (the grid emits the `sovrium:open-drawer` event) carry it: a drawer bound to a record fetches the clicked record, generates a form from the table's field schema (respecting field types + field-level read/write permissions), and saves edits via the record CRUD API.

### Why a specialization rather than hand-authoring a form per table

The dashboard administers **every** table in the operator's app — its field set is only known at runtime from the config. A hand-authored form per table is impossible for a console every app shares. The record-detail drawer must **derive** its form from the table's field schema (the same field-type vocabulary the platform already renders), so one component serves all tables. It also honors field-level permissions (a reader whose role may not change the table sees a read-only record), through the platform's one permission evaluator.

### Native icons (no emoji)

The drawer's affordances (close, edit, save, field-type adornments) use the `icon` component-type (Lucide SVG, `content/icon.ts`), never an emoji.

### Vision alignment (docs/vision/VISION.md)

A schema-derived record editor is "configuration over coding" at its purest: the data model defines the editor. Every app that uses `table` gains a record detail/edit experience for free.

---

## US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER: Open and edit a record in a schema-derived drawer

**As a** Sovrium admin browsing a table's data grid, **I want to** open a drawer (on row click) showing every field of that record in a schema-derived form I can edit and save, **so that** I get an Airtable-grade detail/edit experience for any table without a hand-authored form — and any app using `table` gains the same.

### Behavior contract

- Clicking a `table` row dispatches the `openDrawer` action; the record-detail drawer opens for that record id.
- The drawer fetches the record (`GET /api/tables/:t/records/:id`) and renders one form control per field, typed from the table's field schema, honoring field-level read/write permissions.
- An admin may edit and save (`PATCH …/records/:id`).
- Save surfaces validation errors inline and refreshes the grid row on success.
- Close/edit/save affordances use native `icon` (Lucide) — no emoji. SSR renders a closed drawer; it hydrates to interactive.

### Acceptance Criteria

The drawer is exercised through the console's Records grid: a row click opens it, and the save targets the record CRUD API.

| Spec ID                                                   | Criterion                                                                                                                                                                                                                                                                                                                                          | Status |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-001               | Clicking a `table` row opens the record-detail drawer (built on the EXISTING `drawer` + `table.onRowClick: openSheet`, not a parallel mechanism)                                                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-002               | The drawer fetches the record (`GET …/records/:id`) and renders a **schema-derived** form: one editable control per table field, typed from the field schema                                                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-003               | Editing a field and saving persists via `PATCH /api/tables/:t/records/:id` (the existing CRUD) and refreshes the grid row                                                                                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-004               | A save with an invalid value surfaces an inline validation error; the drawer stays open and no PATCH is issued on failure                                                                                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-005               | The console's record drawer carries the generic drawer's Details and Activity tabs; Activity lists the record's changes newest first, and the address names the tab under the console's mount                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-006               | The console's record drawer shows a select value in the colour its option declares, as the grid row it was opened from does; a value whose option declares no colour is drawn uncoloured                                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-007               | The record sheet’s header names the record it holds (its title field’s value, never a generic “Record details”) and holds Previous and Next through the grid, with the record’s place in it (“1 of 2”)                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-008               | On a table that declares comments, the record sheet has a Comments tab beside Activity: the operator reads the record’s thread there and adds to it                                                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-009               | On a host that declares no labels, the record sheet and the grid name each field in readable sentence case (`due_date` reads “Due date”), never by its raw name nor in Title Case                                                                                                                                                                  | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-010               | A field’s declared `description` reads as help under its control in the record sheet, and describes that control                                                                                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-011               | A console reader whose role may not change the table reads the record sheet read-only on every tab: no box to type in, no Save nor Cancel                                                                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-012               | The record sheet draws exactly the fields the records API returns to its reader: a field it withholds (by a field rule, or a count over a table she may not read) has no row, no label and no placeholder, while “—” marks a readable field that is empty. An admin reads a field the app opens to admins and members, a read-only reader does not | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-013               | The record’s place in the header counts the whole table the grid reads, not the page it has loaded, and keeps counting so as Previous and Next step through it: the first record of 28 reads “1 of 28” and the next one “2 of 28”; the first one on the second page reads “26 of 28”, the next “27 of 28”                                          | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-014               | In a grid grouped by a field, the record’s place counts every record the grid reads across its groups, not the group it sits in, and keeps counting so as Previous and Next cross from one group to the other: the first of 8 records in the second of two groups of 20 reads “13 of 20”, the next “14 of 20”, and two steps back “12 of 20”       | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-015               | In a read-only record sheet, a relationship reads as the names of the records it links (their title field, as the grid prints them), never as their ids, and a long list is cut short with an ellipsis inside the sheet rather than running past its edge                                                                                          | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-016               | In a read-only record sheet, an empty attachment field (several files or one) reads “—” under its label, as any empty readable field does, never a bare label                                                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-017               | On the record sheet’s Details tab, Save stays off until the operator changes a value, and turns off again when the value is put back as it was loaded; pressing Enter on the untouched sheet sends nothing                                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-REGRESSION        | A row click opens the schema-derived drawer, an invalid save shows inline errors, and a valid edit persists via PATCH, in one workflow                                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-001        | A `record-drawer` bound via `dataSource.system` (`SystemDetailSourceSchema`) opens from a system-source `table` row and fetches the row's detail from `system.endpoint` (`/api/admin/automations/runs/:runId`), never `/api/tables/:t/records/:id`                                                                                                 | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-002        | The clicked row id is injected into the endpoint's `:param` placeholder (`param`); the resolved record (at `recordKey`, or the whole body) populates the drawer's `recordFields` controls                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-003        | A system-detail drawer is READ-ONLY: no Enregistrer/save affordance and no PATCH is ever issued (there is no records table to write)                                                                                                                                                                                                               | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-004        | `app.tables` cross-validation is SKIPPED for a system-detail drawer: `recordFields` that are NOT fields of any declared table boot and render against the endpoint envelope                                                                                                                                                                        | ✅     |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-REGRESSION | An admin opens a run-detail drawer from a system-source runs grid: it fetches the detail endpoint with the row id injected, renders endpoint-shaped fields read-only, and never touches the records API — one workflow                                                                                                                             | [ ]    |

### E2E spec ID → file mapping

| Spec ID range                                                                   | Spec file                                                       |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-001 .. -017 + -REGRESSION               | `specs/admin/console/dashboard/component-record-drawer.spec.ts` |
| ADMIN-DASHBOARD-COMPONENT-RECORD-DRAWER-SYSTEM-001 .. -004 + -SYSTEM-REGRESSION | `specs/admin/console/dashboard/component-record-drawer.spec.ts` |

### Implementation References

- **Base**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`
- **Trigger**: `table.onRowClick: { action: 'openDrawer' }` + the `sovrium:open-drawer` event
- **Record CRUD**: `api/tables/record-*.ts` — `GET/PATCH /api/tables/:t/records/:id`, `/history`
- **Field renderers**: the platform's field-type renderers
- **Permission evaluator**: `src/domain/models/app/auth/permissions.ts`
- **Icon**: `src/domain/models/app/pages/components/component-types/content/icon.ts`
- **E2E Spec**: `specs/admin/console/dashboard/component-record-drawer.spec.ts`

---

---

### A drawer over a system detail source (list → detail drill-down)

> Same user story (`US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER`) : the drawer also binds to a system DETAIL endpoint (the reusable single-record read binding), not only `/api/tables/:t/records/:id`. The `-SYSTEM-*` spec IDs above are in the same `specs/admin/console/dashboard/component-record-drawer.spec.ts`.

**As a** Sovrium admin browsing a **system-source** directory (e.g. the Exécutions runs grid, itself a `table` bound via `dataSource.system`), **I want** clicking a row to open a record-detail drawer that fetches that row's **detail** from a system endpoint, **so that** the read-only operational data console gets the same Airtable-grade list → detail drill-down for system data that it has for DB tables.

The record-detail drawer's `dataSource` is a discriminated union `{ table } ∪ { system: SystemDetailSourceSchema }`. When `dataSource.system` is present:

1. The drawer fetches **`system.endpoint`** with the clicked row id substituted into the endpoint's `:param` placeholder (`param`, default `id`) — e.g. `/api/admin/automations/runs/:runId` — instead of `/api/tables/:t/records/:id`.
2. The response is normalized to the single record at **`recordKey`** (or the whole body when absent); its id is read from `idKey`. The drawer's authored `recordFields[]` render against that endpoint envelope.
3. The drawer is **READ-ONLY** for a system source — there is no records table to PATCH, so no Enregistrer/save affordance is offered and no PATCH is ever issued.
4. **`app.tables` cross-validation is SKIPPED** — `recordFields` describe the endpoint envelope shape, not a declared table.

> **Dogfooding**: the same single-record system-detail binding is available to ANY Sovrium app config (a record-bound `drawer`, `record-field`, page-level `mode: single`), not just the admin dashboard — see `US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-007` and `US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-DETAIL`.

Its acceptance criteria are the `-SYSTEM-*` rows in this US's **Acceptance Criteria** table above (kept in one table so they stay attributed to `US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER`).

#### Implementation References (system detail source)

- **Binding capability**: `src/domain/models/app/pages/components/system-detail-source.ts` → `SystemDetailSourceSchema` (the single-record counterpart to the rows-envelope `SystemSourceSchema`)
- **Drawer key**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts` → `drawerFields.dataSource` (the `{ table } ∪ { system }` union)
- **Detail endpoint**: `GET /api/admin/automations/runs/:runId` — `src/presentation/api/admin/automations-routes.ts`
- **Sibling capabilities**: `US-PAGES-DATA-COMPONENTS-RECORD-DETAIL-VIEW-007` (record-field self-binding) and `US-PAGES-DATA-COMPONENTS-DATA-BINDING-SYSTEM-DETAIL` (page-level `mode: single`)

---

## Example configuration

The record-detail/edit drawer is a `drawer` carrying a `dataSource`. Its
schema-derived form is authored as `recordFields[]` (one `{ name, type }` per
field control). The component appears in three config positions, each shown
below.

### As a top-level reusable component (`components[].recordFields`)

A record-bound `drawer` registered at app level (referenced by a `table`'s
`onRowClick: { action: 'openDrawer', component: 'contact-detail' }`):

```yaml
components:
  - type: sheet
    id: contact-detail
    dataSource:
      table: contacts
    canEdit: true
    recordFields:
      - name: full_name
        type: single-line-text
      - name: email
        type: email
      - name: status
        type: single-select
```

### Nested inside a parent component's `children` (`components[].children[].recordFields`)

The same record-bound `drawer` composed under a container component's `children`:

```yaml
components:
  - type: container
    element: section
    children:
      - type: sheet
        id: order-detail
        dataSource:
          table: orders
        canEdit: false
        recordFields:
          - name: order_number
            type: single-line-text
          - name: total
            type: number
```

### Placed directly on a page (`pages[].components[].recordFields`)

A record-bound `drawer` authored inline within a page's component list:

```yaml
pages:
  - path: /admin/contacts
    components:
      - type: sheet
        id: page-record-detail
        dataSource:
          table: contacts
        canEdit: true
        recordFields:
          - name: full_name
            type: single-line-text
          - name: notes
            type: long-text
```

### Bound to a system DETAIL endpoint (`dataSource.system`, list → detail drill-down)

A read-only record-bound `drawer` opened from a **system-source** `table` (the
runs grid) that fetches the clicked row's detail from a system endpoint instead
of `/api/tables/:t/records/:id`:

```yaml
components:
  - type: sheet
    id: run-detail
    # System DETAIL-endpoint binding — mutually exclusive with `table`.
    dataSource:
      system:
        endpoint: /api/admin/automations/runs/:runId # required; :runId is the id slot
        param: runId # clicked row id injected into :runId (default 'id')
        # recordKey is omitted here: the runs detail endpoint returns the record at
        # the top level. Set recordKey only for endpoints that nest it under a key.
    # READ-ONLY: a system-detail drawer offers no save (no records table to PATCH).
    canEdit: false
    # recordFields describe the ENDPOINT envelope — NOT app.tables fields.
    recordFields:
      - name: automationName
        type: single-line-text
      - name: status
        type: single-line-text
      - name: durationMs
        type: number
```

## Out of scope

- The data grid itself (views, search, sort, bulk) — `table` and `US-ADMIN-CONSOLE-DASHBOARD-TABLES-DATA`.
- Creating NEW records — the grid toolbar's create affordance (covered by the list-page / Données US), distinct from the detail/edit drawer.
- A bespoke drawer mechanism: a record sheet is a `drawer`.

## Dependencies

- The `drawer` overlay component-type + `table.onRowClick`.
- The record CRUD API + field renderers + permission evaluator .

## Implementation Notes

- A record sheet is not an overlay primitive of its own: it composes `drawer` with a schema-derived record form, and the record-form logic lives in the island.
- The form is **derived from the table field schema at render time** — the same vocabulary the platform already renders elsewhere — so one component serves every table in any app.
- Honor field-level permissions: a field the role cannot read is hidden; a field it cannot write is shown read-only, through the platform's one permission evaluator.
