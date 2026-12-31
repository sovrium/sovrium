# Data Matrix

> **Feature Area**: Pages - Matrix Component (two sets crossed, cells drawn as glyphs)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/matrix/index.ts#matrixFields`
> **E2E Specs**: `specs/pages/data-components/data-matrix/`

---

## Overview

`matrix` draws two sets of things crossed. Its rows and its columns are both **nodes** of a
graph read from a system endpoint, and each intersection is a **glyph** rather than a word: a
mark that says "create and read, not update, not delete" in one shape a reader can scan a whole
grid of.

### Why `table` cannot express it

Two reasons, and neither is cosmetic.

- **`table` renders text cells.** A grid whose cells each hold `RCUD` is a grid nobody can read
  across; the whole value of a matrix is that a column of marks has a silhouette.
- **`table.columnsFrom` is table-bound.** Its columns are the fields of a declared `tables[]`
  entry. A matrix's columns are DATA — one per node the bound endpoint returns — so expressing
  it as a `table` means an author restating the column set by hand every time the data changes,
  and getting a stale grid the day a role is added.

### It renders SERVER-SIDE. It is not an island.

Nothing on a matrix is dragged, typed into, or re-fetched: it is a static drawing of one read.
So the grid is produced by the SSR renderer, which fetches the bound endpoint **with the
caller's own credentials on the render path** — the pattern `fetchSystemRows` /
`fetchSystemRecord` (`src/presentation/api/runtime/page-endpoint-readers.ts`, read in process as the page's reader) establish — and ships HTML. Four consequences, all deliberate:

1. no `React.lazy` entry, no `ISLANDS` registration, no `ISLAND_MOUNT_CEILINGS` baseline, no
   recharts, and not one byte added to the client bundle (eco **R2**);
2. the grid **and its accessible twin** are in the first response, so a reader with no scripting
   — and a crawler — get the facts rather than a skeleton;
3. rows a visitor may not see never reach a page rendered for them, because the read is theirs;
4. a degraded read is a render-time fact rather than a client-side state, which is what lets
   `degraded` be reported honestly instead of arriving after the document as an empty grid.

### Where the engine uses it

The console's Organisation page, drawing **resources x grant sources** over the shipped
`GET /api/admin/organisation/graph`
(`src/domain/models/api/admin/organisation/graph.ts`). Every vocabulary that read owns —
node kinds, `family`, `level`, the `RCUDWAI` ops alphabet, `viaOpenRung` — stays in the CONFIG,
never in the schema. `groupBy: 'family'` and `sortBy: 'level'` name **fields of a node**, so
they are open strings; closing them to `'family'` / `'level'` would hard-code one endpoint's
shape into the platform.

Exactly two things are closed, and both because the **renderer** enumerates them: `cell.glyph`
(it draws each one) and `sortDirection` (a direction is platform vocabulary where the field
being sorted is not).

### The DOM contract

The elements a renderer has to hit exactly:

| Element                                   | Contract                                                                                                             |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `[data-component-type="matrix"]`          | the component root, emitted by the shared component renderer                                                         |
| `[data-matrix-grid]`                      | the drawing. `role="img"` + `aria-label` when `label` is set; `aria-hidden="true"` when it is not                    |
| `[data-matrix-row="<nodeId>"]`            | one row header per admitted row node, carrying the node's `label` as its text                                        |
| `[data-matrix-row-group="<value>"]`       | one band per distinct `rows.groupBy` value, wrapping the rows it holds                                               |
| `[data-matrix-column="<nodeId>"]`         | one column header per admitted column node, in `sortBy` / `sortDirection` order                                      |
| `[data-matrix-cell="<rowId>:<columnId>"]` | every intersection, populated or not                                                                                 |
| `[data-matrix-glyph="…"]`                 | on a POPULATED cell only, naming the glyph actually drawn after the degradation ladder. Absent on an empty cell      |
| `[data-matrix-ops="RCUD"]`                | on a populated cell carrying ops, the letters verbatim                                                               |
| `[data-matrix-flagged="true"]`            | on a populated cell whose `cell.flag.field` is true                                                                  |
| `[data-matrix-twin]`                      | the accessible twin: a real `<table>`, ALWAYS rendered, never `aria-hidden`                                          |
| `[data-matrix-twin-row]`                  | one row per POPULATED cell — resource, grant source, ops, flag                                                       |
| `[data-matrix-empty]`                     | the `emptyMessage`, rendered INSTEAD of the grid when an axis admits nothing. NOT used for a sparse or degraded read |
| `[data-matrix-degraded]`                  | rendered when the body's `degraded[]` is non-empty, naming each unresolved source                                    |

### Named gaps — deliberate, not oversights

- **No field-level or row-level exception tables.** The `/api/admin/organisation/graph` body carries
  **no** field-permission and **no** row-predicate data on any node or edge. The accessible twin
  enumerates **cells** (resource · grant source · ops · flag), which is what the wire carries.
- **No `onRowClick` / drawer action.** A matrix is a drawing, not a navigation surface.
- **No DB-table `dataSource` arm.** A matrix over DB rows has no defined meaning — nothing in a
  table says which rows are the axes and which cells connect them — so the arm would decode and
  then render nothing. A union with one unusable arm advertises a capability, passes decode, and
  fails silently at render.
- **`columns.groupBy` bands the columns as `rows.groupBy` bands the rows** (`APP-PAGES-MATRIX-027`):
  the axis schema is symmetric, and so is the drawing. The spec bands the column axis by `kind` —
  the one node field the three column kinds share, `family` being published on resource nodes and
  therefore on this board's ROWS — reads its expected band count off the graph the way `-004` reads
  its families, and asserts that a band HOLDS its columns rather than sitting above them. It also
  asserts the row axis is still banded.
- **No rendered legend.** `cell.flag.label` reaches the accessible twin's flag column and the marked
  cell's `title`, and nothing else: `APP-PAGES-MATRIX-017` asserts the label's occurrence count
  equals the flagged-edge count exactly.

## US-PAGES-DATA-COMPONENTS-DATA-MATRIX-GRID-RENDERING: Grid rendering

**As a** developer,
**I want to** cross two sets of nodes from one bound graph into a grid whose axes I declare by
node kind, group and order,
**so that** an operator can see which things reach which other things at a glance, without my
restating a column set by hand every time the data changes.

### Configuration

```yaml
pages:
  - id: organisation
    name: organisation
    path: /organisation
    components:
      - type: matrix
        dataSource:
          system:
            endpoint: /api/admin/organisation/graph
        rows:
          kinds: [table, page, form, bucket, agent-resource]
          groupBy: family
        columns:
          kinds: [role, team, open]
          sortBy: level
          sortDirection: desc
        cell:
          from: edges
          kind: grant
          glyph: quadrant
          opsField: ops
          flag:
            field: viaOpenRung
            label: Through the open rung
        label: Who can do what to what
        emptyMessage: No grants declared.
```

`rows` and `columns` are the **same shape**, deliberately. A matrix that groups its columns and
sorts its rows is a config change, not a schema change.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                           | Status |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MATRIX-001             | `type: 'matrix'` decodes, the page boots, and the grid is in the FIRST response with no island mounted                                                                              | ✅     |
| APP-PAGES-MATRIX-002             | `rows.kinds` admits exactly the declared node kinds as rows; an undeclared kind is not drawn                                                                                        | ✅     |
| APP-PAGES-MATRIX-003             | `columns.kinds` admits exactly the declared node kinds as columns, including the open rung                                                                                          | ✅     |
| APP-PAGES-MATRIX-004             | `rows.groupBy` bands the rows by a node field, one band per distinct value                                                                                                          | ✅     |
| APP-PAGES-MATRIX-005             | `columns.sortBy` + `sortDirection: desc` orders the columns most-privileged first                                                                                                   | ✅     |
| APP-PAGES-MATRIX-006             | The read carries the CALLER's credentials: a non-admin gets no grid, not somebody else's                                                                                            | ✅     |
| APP-PAGES-MATRIX-027             | `columns.groupBy` bands the columns by a node field, one `data-matrix-column-group` per distinct value                                                                              | ✅     |
| APP-PAGES-MATRIX-GRID-REGRESSION | An operator opens the page and reads a grouped, ordered grid of their own configuration                                                                                             | ✅     |
| APP-PAGES-MATRIX-028             | Name the grid's parts as shadcn/ui's Table does (the grid, its column strip, each row, each column heading and each cell), and draw a band's name as a muted caption row            | ✅     |
| APP-PAGES-MATRIX-029             | Draw an empty cell as an em dash in the muted foreground, and a populated cell's glyph without one                                                                                  | ✅     |
| APP-PAGES-MATRIX-030             | On a phone, a matrix scrolled sideways keeps its header corner and its row names opaque, in the page background of either scheme: no column name or band caption shows through them | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/matrix/schema.ts` -> `MatrixAxisSchema`, `MatrixDataSourceSchema`
- **Render-path read**: `src/presentation/api/runtime/page-endpoint-readers.ts` (`fetchSystemRows` / `fetchSystemRecord`, built by `pageEndpointReadersOf`, reading in process through `callerReadSender` as the page's resolved reader)

---

### On the shadcn/ui anatomy (`-028`, `-029`)

The drawn grid takes shadcn/ui's Table anatomy on `data-slot` beside its `data-matrix-*` markers: `table` on `data-matrix-grid`, `table-header` on the column strip, `table-row` on each `data-matrix-row`, `table-head` on each `data-matrix-column` and `table-cell` on each `data-matrix-cell`. A band's name — a row group's or a column group's — is a caption-style row, `matrix-band`, written small in the muted foreground (`-028`). An empty intersection shows an em dash in the muted foreground, so a reader tells "no grant" from "not drawn yet"; a populated cell keeps its glyph and shows no dash (`-029`). The grid keeps its single accessible name and its twin, and the ops letters keep the mono face.

---

## US-PAGES-DATA-COMPONENTS-DATA-MATRIX-CELL-GLYPHS: Cell glyphs

**As a** developer,
**I want to** choose how a populated intersection is drawn, and have a cell whose data the
chosen glyph cannot express degrade to something that still carries the facts,
**so that** one grid can hold grants of different shapes without either losing information or
needing a glyph rule per row group.

### The degradation ladder

`glyph` is ONE value and a real grid draws more than one, because the glyph follows the **ops
shape**: an `RCUD` grant reads as a quadrant, a `RW` or `AI` grant has no four corners to sit in,
and a grant carrying no `ops` at all has no letters to print. One board draws all three at once
(`TABLES · R C / U D`, `BUCKETS · R W`, `AGENTS · ai access`, `PAGES · single grant`).

So `glyph` names the cell's **primary** rendering, and the renderer contract is:

1. a cell whose `ops` the declared `glyph` can express is drawn in it;
2. a cell whose `ops` it cannot **degrades to `ops-label`** — the letters are printed rather
   than dropped, because dropping them would make an `RW` grant and an `AI` grant the same mark;
3. a matching edge carrying **no `ops`** renders **`filled`** — connected, with nothing further
   claimed.

The rejected alternative was a glyph per row group. It makes the glyph a property of the ROW
AXIS, so a grid grouped a different way has to restate every mapping, and two configs could then
disagree about how the same `RCUD` grant is drawn.

The `R C / U D` corner mapping itself is a **renderer constant**, not config: an author who
could re-map it could ship a grid whose key and glyphs disagree.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                            | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MATRIX-007              | `cell.kind` admits only matching edges; an intersection with no matching edge renders an EMPTY cell  | ✅     |
| APP-PAGES-MATRIX-008              | `glyph: 'quadrant'` draws the four-corner mark for a four-letter `RCUD` grant                        | ✅     |
| APP-PAGES-MATRIX-009              | `glyph: 'filled'` draws a solid mark and claims nothing about the operations                         | ✅     |
| APP-PAGES-MATRIX-010              | `glyph: 'ops-label'` prints the ops letters verbatim in the cell                                     | ✅     |
| APP-PAGES-MATRIX-011              | A declared `quadrant` degrades to `ops-label` for `RW` / `AI`, and to `filled` for an ops-less grant | ✅     |
| APP-PAGES-MATRIX-012              | `cell.flag` marks exactly the cells whose flag field is true, and no others                          | ✅     |
| APP-PAGES-MATRIX-GLYPH-REGRESSION | One grid draws quadrants, letters and filled marks side by side, and flags the open-rung cells       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/matrix/schema.ts` -> `MatrixCellSchema`, `MatrixGlyphSchema`, `MatrixCellFlagSchema`

---

## US-PAGES-DATA-COMPONENTS-DATA-MATRIX-ACCESSIBLE-TWIN: Accessible twin

**As a** developer,
**I want to** have every fact the drawing carries also exist as a real table beneath it,
**so that** a grid of glyphs is readable by somebody who cannot see glyphs — which is the only
condition under which shipping a grid of glyphs is defensible at all.

### The contract, and why `label` is the switch

A grid of marks is not accessible by itself. There are two states and no third:

- **`label` present** — the grid is `role="img"` carrying it as its `aria-label`, so a
  screen-reader user meets **one named figure** instead of a table of marks with no text in it.
- **`label` absent** — the grid is `aria-hidden`, and the twin carries the facts **alone**. An
  unnamed figure announced as a figure is noise; silence plus a real table is the better reading.

The twin is **never optional, in either state**. It is the primary artifact, not a fallback,
which is why no config key can switch it off — an author who could omit it could ship a grid
whose facts exist only as marks.

Its columns are a renderer constant: **resource · grant source · ops · flag**, one row per populated
cell.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                         | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MATRIX-013             | `label` present: the grid is `role="img"` carrying it as the accessible name                      | ✅     |
| APP-PAGES-MATRIX-014             | `label` absent: the grid is `aria-hidden` and exposes no accessible name                          | ✅     |
| APP-PAGES-MATRIX-015             | The twin is a real table and renders in BOTH states, never `aria-hidden`                          | ✅     |
| APP-PAGES-MATRIX-016             | The twin has exactly one row per POPULATED cell, and no row for an empty intersection             | ✅     |
| APP-PAGES-MATRIX-017             | A flagged cell's twin row names the flag with `cell.flag.label`, and an unflagged row does not    | ✅     |
| APP-PAGES-MATRIX-TWIN-REGRESSION | The same grid read twice (once as a named figure, once as the table alone) carries the same facts | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/matrix/fields.ts` -> `label`
- **Keyboard contract**: `specs/admin/console/dashboard/a11y-keyboard.spec.ts` (the console's existing contract the twin inherits)

---

## US-PAGES-DATA-COMPONENTS-DATA-MATRIX-EMPTY-AND-DEGRADED: Empty and degraded reads

**As a** developer,
**I want to** tell an empty grid and a broken read apart at a glance,
**so that** an operator never reads calm where the truth is an outage.

### Why these are four states and not one

`GET /api/admin/organisation/graph` carries a required `degraded[]`: sources that could not be
resolved, so their contribution is **missing rather than empty**. Its own schema records why the
distinction is load-bearing — a missing `team_member` read silently turns _"Lea Fontaine bridges
Sales and Office"_ into _"nobody bridges anything"_, which is a finding that quietly disappears.

A matrix inherits that hazard and must not flatten it:

- **empty** — the read succeeded and admits no rows (or no columns) at all. There is no geometry
  to draw, so `emptyMessage` renders INSTEAD of the grid. This is the honest quiet state.
- **sparse** — the read succeeded, the axes resolve, and no edge matches `cell.kind`. The GRID
  renders with every cell empty. Collapsing this into _empty_ would hide a resource nobody has
  been granted, which is a **finding**, not a blank.
- **degraded** — the read succeeded and named an unresolved source. The grid still renders what
  it has, and the unresolved sources are named beside it. `emptyMessage` is **not** used.
- **refused** — the read did not succeed for this caller. A grid claiming zero grants must not be
  drawn.

Every one of the four is reached **without mocking**, and that is not incidental: the read runs
server-side on the render path, so a `page.route` intercept never sees it and a spec built on one
would assert against the healthy body while believing it had substituted another. _Empty_ is a
config admitting a kind the instance declares none of; _sparse_ is an agent-only instance, whose
`agent-resource` rows carry `trigger` edges and never a `grant`; _degraded_ drops the pause
ledger the third source reads; _refused_ is an ordinary member.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                     | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MATRIX-018                 | An axis admitting nothing renders `emptyMessage` and no grid                                  | ✅     |
| APP-PAGES-MATRIX-019                 | Rows present but no matching edge renders the GRID with every cell empty, not the empty state | ✅     |
| APP-PAGES-MATRIX-020                 | A degraded read names each unresolved source and does NOT render as an empty-but-healthy grid | ✅     |
| APP-PAGES-MATRIX-021                 | A read the caller is refused does not draw a grid claiming zero grants                        | ✅     |
| APP-PAGES-MATRIX-DEGRADED-REGRESSION | The four reads stay tellable apart from each other                                            | ✅     |

### Implementation References

- **Wire**: `src/domain/models/api/admin/organisation/graph.ts` -> `adminOrganisationGraphResponseSchema.degraded`
- **Schema**: `src/domain/models/app/pages/components/component-types/data/matrix/fields.ts` -> `emptyMessage`

---

## US-PAGES-DATA-COMPONENTS-DATA-MATRIX-SCHEMA-REFUSALS: Schema refusals

**As a** developer,
**I want to** have a matrix I have mis-declared refused when the app boots,
**so that** I meet my mistake at `sovrium validate` rather than as a grid that renders the wrong
thing, or nothing, with no error anywhere.

### What is refused, and what is merely lost

Refused at boot: an empty `endpoint`; a `glyph` the renderer cannot draw; a DB-table
`dataSource`; a `flag` carrying only one of its two required keys; an empty `kinds` list.

**Not** refused: the app schema is not `strictKeys`, so an unrecognised key on a matrix binding —
`rowsKey`, the word an author reaching for the shared rows-list vocabulary would write — is
**silently stripped**. The grid renders from the default `edges` and nothing says the key was
ignored. That is a platform-wide property rather than a matrix one; it is pinned in the unit tests
beside the schema.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                             | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-MATRIX-022                | An empty `dataSource.system.endpoint` is refused at boot, naming the offending path   | ✅     |
| APP-PAGES-MATRIX-023                | A `cell.glyph` outside `quadrant` / `filled` / `ops-label` is refused at boot         | ✅     |
| APP-PAGES-MATRIX-024                | A DB-table `dataSource` is refused at boot rather than decoding and rendering nothing | ✅     |
| APP-PAGES-MATRIX-025                | A `cell.flag` with a `field` and no `label` is refused at boot                        | ✅     |
| APP-PAGES-MATRIX-026                | An empty `rows.kinds` list is refused at boot rather than reading as "admit nothing"  | ✅     |
| APP-PAGES-MATRIX-REFUSAL-REGRESSION | Every mis-declaration is met at boot, and the valid config next to it still boots     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/matrix/schema.ts`
- **Unit tests**: `src/domain/models/app/pages/components/component-types/data/matrix/schema.test.ts`
