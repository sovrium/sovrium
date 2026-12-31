# ADR 063: The Sheet: a Lazy Island on `@tanstack/react-virtual`, and Operation Batches as a Record Update

**Status**: Accepted. D2 is amended by A1 below.
**Date**: 2026-11-12
**Decision Makers**: Architecture Review
**Related**: DEC-1537 (the product shape) · DEC-396 (the single record write road) · DEC-1337 (engine-kept columns) · [ADR-062](./062-one-formula-language-in-the-domain.md) (the formula language the sheet evaluates) · [ADR-034](./034-placement-architecture-one-derivable-home-per-file.md) · [ADR-045](./045-shadcn-as-the-design-system.md) · [ADR-050](./050-code-steps-run-off-the-event-loop.md) · [ADR-059](./059-page-weight-island-preload-and-css-attribution.md) · [ADR-061](./061-parity-wave-1-runtime-dependency-intake.md) D7 (how an accepted package is added)

---

## Context

DEC-1537 makes a spreadsheet a `sheet` field (a JSON document in a record) edited through a
`sheet` page component, with edits sent as batches of operations to a new endpoint. It asks
whether `@tanstack/react-virtual` may enter the client bundle, what the island's tier and budgets
are, and how the new write road stays under the write-road invariants.

What was verified:

- **`@tanstack/react-virtual` 3.14.26** (npm registry, 2026-11-12): MIT, ESM only
  (`"type": "module"`), `"sideEffects": false`, 63,729 bytes unpacked, one dependency
  (`@tanstack/virtual-core` 3.19.11, MIT, ESM), React 16.8 to 19 as peers, published 2026-11-03.
  A minified bundle of `useVirtualizer` with React external measures 36,112 bytes (10,889 gzip).
  Neither package is in `bun.lock` today; the TanStack family is (`@tanstack/react-query`,
  `@tanstack/react-table`).
- **Island tiers** are `runtime`, `hooks`, `parts` (`ISLAND_TIERS`, `eslint/layout.ts`); a
  component type is a directory under `src/presentation/islands/`, and `--explain` accepts
  `src/presentation/islands/sheet/sheet-grid.tsx`. `*-island.tsx` files carry `max-lines: 250`
  (`eslint/ecoconception.config.ts`).
- **The write road.** DEC-396's two rules (`sovrium/no-raw-record-write-import`,
  `sovrium/no-direct-record-repository-write`, `eslint/record-writes.config.ts`, zero baseline)
  make the record orchestrations the only way to the repository's write methods. DEC-1337's
  refusal of engine-kept columns is `src/presentation/api/tables/engine-column-guard.ts`, applied by
  the record write handlers. `Row-Level Door Census` (`scripts/drift/check-row-level-door-census.ts`)
  fails a new module importing the row-level gate until it has a registry row.
  `RecordWriteUnit.inOneTransaction` and `afterCommit` exist
  (`src/application/ports/repositories/tables/record-write-unit.ts`,
  `src/application/ports/contracts/after-commit.ts`).
- **History** is `activity_logs.changes`, a JSON column (`drizzle/schema-sqlite/activity-log.ts`).
- **A `json` field** is already `jsonb` on PostgreSQL and text on SQLite.
- **XLSX reading** exists as `readXlsxForImport`
  (`src/application/use-cases/automations/action-handlers/file/xlsx-cell-formats.ts`), used by
  `sovrium import`; the LibreOffice conversion in `src/cli/commands/import/office-sources.ts` is for
  Excel 97 files only and spawns a process.

## Decision

### D1 — `@tanstack/react-virtual`: accepted, lazy-only

Taken as a runtime dependency, imported only under `src/presentation/islands/sheet/`, reached only
through the sheet island's `React.lazy` entry. The data table may adopt it later through its own
decision; until then an ESLint `no-restricted-imports` entry confines it to the sheet directory.

### D2 — Placement and budgets

- `src/presentation/islands/sheet/`: the component-type directory, with `sheet-island.tsx` (at most
  250 lines) as the lazy entry and its private parts beside it. **No new island tier**: the request
  asked for one, but tiers are the three rungs shared code moves down; a feature is a component-type
  directory, and grid primitives another island needs later go down to `parts/`.
- Server side: the operations use-case in `src/application/use-cases/tables/`, the document schema
  and the operation algebra (apply, rebase, reference rewriting) in
  `src/domain/models/app/tables/fields/` beside the field type, pure and Effect-free like the
  language (the island applies operations optimistically from the same module).
- **Mount ceiling**: at most 300 KB minified mount cost with the core formula language (ADR-062
  D9), the row recorded at first measurement with the formula of
  `scripts/lib/drift/island-mount-ceilings.ts` (`max(measured × 1.15, measured + 8 KB)`). For scale:
  the largest island today, the data table, is held at 644 KB.
- **Chunk count**: the island's first row is written by `--freeze-chunk-counts` in `SHEETGRID-1`;
  thereafter it only goes down ([ADR-059](./059-page-weight-island-preload-and-css-attribution.md)).
- **Eager closure**: nothing of the sheet is in any page's eager closure; a page without a `sheet`
  component pays zero bytes, which `Island Payload Budget`'s eager measurement already proves.

#### D2 Amendment A1 (2026-11-16): split by gesture, one lazy engine

`SHEETGRID-2` (layout, range selection, find and replace) was built at 139,872 B to mount, +47 %
on 94,962 B, and five files. Measured from the build output, ~22.7 KB of the growth was the layout
algebra, most of it needed by no first paint. Three rules follow.

- **What is in the mount is decided by gesture.** The mount holds what reading a stored sheet needs
  on first paint (drawing its layout, selection, the menus and their words, and the eager core of the
  algebra that every batch runs: precheck, accounting, the working copy, the layout reading). What only
  an editing gesture needs (an operation's code, its checks, find) is behind an `import()`, loaded on
  that gesture or right after mount when the document needs it, and a batch that arrives before its
  code is queued in order, never refused.
- **One lazy chunk imports domain values: `sheet-engine`.** A lazy chunk holding domain code always
  reaches the address, working-copy and ceiling modules the island holds, so Bun emits them once as a
  chunk both load: no bytes added, one parallel preloaded request. Two such chunks reach different
  module sets and fragment into several shared chunks, so the sheet keeps exactly one. Every other lazy
  chunk (dialogs, the find bar) imports `react`, design primitives and its own files, and receives the
  rest as props. The island's chunk count is therefore **5**, its fifth file being that shared chunk;
  the clause above ("only goes down") holds from 5, and a sixth file is fixed by the import, never by a
  raise. `sheet-imports.test.ts` asserts the rule; the gate's count is the backstop.
- **A mount raise is measured plus headroom, never the formula.** On a raise the row is set to the
  measurement plus about 2.5 KB, so the next slice's growth fails the gate and is reviewed here; the
  formula above applies only to a row's first measurement, and to the lazy chunks.

### D3 — Storage and ceilings

The document is the field's column: `jsonb` on PostgreSQL, `text` on SQLite, like a `json` field.
The domain schema decodes the whole document on every write and enforces DEC-1537 point 5 (cells,
bytes, sheets, operations per batch) before anything is stored. A list of records reads a summary
(sheet names, sizes) through a projection in the query, never the column.

**History stores the batch, not the document.** A 5 MB document written twice into
`activity_logs.changes` per edit would make history the largest table of any app with a sheet.
The history entry of a sheet edit records the operations, the version before and after, and the
ranges changed. A restore (RECVER) needs whole documents, so the engine keeps compressed snapshots
of the document in a system table (one at the first version and then at a fixed interval of
versions) and rebuilds a version from the nearest snapshot plus the batches after it. The
interval is measured in `SHEETGRID-1` against a stated storage bound per edit.

### D4 — The write protocol: computed outside the transaction, committed by compare-and-set

DEC-1537 point 2 says "in one transaction under a row lock". The architecture keeps every
observable behaviour of that point and changes how it is achieved:

1. Read the document and its version (no lock held).
2. Apply the batch and recompute the cells it reaches, **outside any transaction**, in a worker
   (ADR-062 D6). A recalculation may take up to two seconds; held inside a transaction it would
   hold SQLite's single writer, or a PostgreSQL row lock, for that long.
3. Commit in one short `RecordWriteUnit.inOneTransaction`: an update of the field **conditioned on
   the version read in step 1**, through the record update orchestration.
4. If the condition fails (another batch landed), re-apply DEC-1537's merge rule against the newer
   version: a content or format batch whose cells nobody touched is rebased and retried, at most
   three times; otherwise the answer is 409 with the current version, as the decision says.

The condition is the one thing the existing update program does not offer, so `SHEETGRID-1` adds
an optional **field-version precondition** to the record update program, evaluated in the same
`UPDATE` statement (`json_extract(col, '$.version') = ?` on SQLite, `(col->>'version')::int = $n`
on PostgreSQL). Nothing else gets a new road.

### D5 — The operations endpoint is a record update, so the existing gates hold it

The endpoint calls the record update orchestration with exactly one field, the sheet field, and
the precondition. Therefore, with no new gate:

- **DEC-396**: a direct repository write from the new handler fails lint (zero-baseline rules).
- **DEC-1337**: the payload the orchestration receives names one declared field, judged by the
  engine-column guard like any update.
- **Permissions**: the update permission, the field's write rule and the row rules apply because
  the orchestration applies them; a record or field the caller may not read answers 404 before
  any computation.
- **Realtime, webhooks, automations**: fired by the orchestration through `afterCommit`.
- **Approval locks and freeze triggers**: they are database triggers on the table; the conditioned
  `UPDATE` meets them like any update, and their refusal fails the batch whole.
- **`Row-Level Door Census`**: the handler imports the row-level gate, so the census fails until it
  has a registry row, which must be a `matrix` row: `SHEETGRID-1` adds a step to
  `specs/tables/permissions/row-level-door-matrix.spec.ts` (a row the reader's rule hides answers
  404 at the operations endpoint).

The **reader-computed cells** of DEC-1537 point 4 (cells reading outside the document) are a READ
door: computed per reader, never stored. Their evaluation calls the record read use-cases for the
reader, never a repository, so the row and field rules are the read path's. `FORMULA-4` and
`SHEETGRID-8` each add a matrix row for that door.

### D6 — XLSX

`SHEETGRID-6` reads `.xlsx` with the pure-JS reader already behind `readXlsxForImport`, and never
the LibreOffice conversion: the server starts no process. Before cells are materialised, the
document ceilings (D3) and an upload ceiling of 20 MB apply on top of the reader's zip limits;
cells are counted while parsing, so a file that would exceed `maxCells` stops at the first cell
over it. If the reader must move to be shared by the CLI and a table use-case without a
cross-slug import, it moves to `src/infrastructure/` in that slice. The writer is EXPORTX-1's
(ADR-061 D6: in house over `fast-xml-parser` and `fflate`).

### D7 — The refused grids, confirmed

| Package                            | Refused because                                                                                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| HyperFormula                       | GPL-3.0-only; the compiled single binary cannot meet it (the reasoning of ADR-061 D2 applies, stronger)                                             |
| `@glideapps/glide-data-grid`       | draws on a canvas: outside the shadcn anatomy and outside the accessibility tree the ARIA grid needs; unpublished since 2024-02                     |
| `@univerjs/core`                   | its own design system and `rxjs`, against ADR-045; several MB                                                                                       |
| `@fortune-sheet/react`             | 8.2 MB, its own UI layer, its own formula engine (a second language, against DEC-1536)                                                              |
| `x-data-spreadsheet`               | unmaintained since 2021, canvas drawing                                                                                                             |
| Handsontable                       | not free for commercial use                                                                                                                         |
| `nspell` and Hunspell dictionaries | unmaintained since 2021; each dictionary carries its own licence and several MB into a binary that ships in every app; the browser's checker serves |

## Gates

| Gate                                                                                                              | Enforces                                        | Exists?       | Built in      |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------- | ------------- |
| `sovrium/no-raw-record-write-import`, `sovrium/no-direct-record-repository-write`                                 | D5: the endpoint goes through the orchestration | exists        | (none needed) |
| `Row-Level Door Census` + a matrix step                                                                           | D5: the new door answers 404 for hidden rows    | exists        | `SHEETGRID-1` |
| `Island Payload Budget` (mount ceiling, chunk count, eager closure)                                               | D2                                              | exists        | `SHEETGRID-1` |
| ESLint `no-restricted-imports` for `@tanstack/react-virtual` outside `islands/sheet/`                             | D1                                              | must be built | `SHEETGRID-1` |
| Unit tests of the operation algebra (apply, rebase, reference rewriting) and of the precondition on both dialects | D4                                              | must be built | `SHEETGRID-1` |
| A unit test that a sheet edit's history entry holds no document                                                   | D3                                              | must be built | `SHEETGRID-1` |
| `Third-Party License Drift`, `Dependency Audit`, Knip                                                             | the intake                                      | exist         | `SHEETGRID-1` |

## Intake (a `build(deps):` commit by the toolchain owner, first in `SHEETGRID-1`)

1. `bun add --exact @tanstack/react-virtual@3.14.26` once that version is at least two weeks old
   (from 2026-11-17); before that date, the newest release that is. `@tanstack/virtual-core` comes
   in at the version it pins.
2. `bun run build:licenses`; commit `src/infrastructure/assets/embedded-licenses.generated.json`
   alone (a product path). Both packages are MIT with their licence file.
3. `bun run scripts/drift/check-third-party-licenses.ts` and
   `bun run scripts/quality/check-dependency-audit.ts` pass.
4. A Core Stack row in `CLAUDE.md` ("lazy-only", like recharts and cmdk) and
   `docs/infrastructure/ui/tanstack-virtual.md`: the Core Stack lists every client UI library.
5. Knip: an `ignoreDependencies` entry naming `SHEETGRID-1` if the import lands in a later commit.
6. Not vendored (ADR-031 vendors foundational dependencies only). No install script.

## Consequences

- The sheet costs nothing to a page without one, and its budget is a measured row from day one.
- The record update program grows one optional precondition, usable by any later field that needs
  compare-and-set; no second write road exists.
- History for sheets is operations plus snapshots, a storage shape no other field has; the restore
  path is the sheet's own.

## Alternatives refused

- **Virtualise in house** (DEC-1537 option 2): rows and columns with variable sizes and frozen
  panes is the part `virtual-core` already does in 36 KB; writing it is cost without benefit.
- **A row lock held across the recalculation**: holds the single SQLite writer, or a PostgreSQL row
  lock, for up to two seconds per batch.
- **A separate write road for sheets**: every rule DEC-396 and DEC-1337 hold would need a second
  implementation.
- **The whole document in each history entry**: unbounded history growth.

## What the first slice must do

- **Spec lane (`SHEETGRID-1`)**: criteria for the 409 on a structural conflict and for a
  content batch landing on a newer version (the rebase), a matrix step for the operations endpoint,
  and a criterion that the list of records returns the summary, not the document.
- **Implementer (`SHEETGRID-1`)**: the precondition on the update program and its two-dialect tests
  first; the endpoint through the orchestration; the worker recalculation (ADR-062 D6); history as
  operations plus snapshots, with the measured interval reported in the hand-back.

## Review

**Review date**: 2027-05-12, or when `SHEETGRID-6` lands, whichever comes first.
