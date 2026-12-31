# Page data plan: one planned read per page, run once, as the caller

**Status**: the design as decided; the sections "As built" and "As built:
a page sent in parts" below are the code as it stands (compiler, runner, payload, the streaming
render) and win over the design text wherever the two differ. The plan-only partial is not built. Decision record: [ADR-067](../decisions/067-engine-owns-data-loading-page-data-plan.md).
Lane checklist: `.claude/rules/data-loading.md`.

**Scope**: every read a page makes to draw itself on the server and to start its islands. The
write side and navigation are [write-refresh-contract.md](./write-refresh-contract.md) and
[engine-navigation.md](./engine-navigation.md).

A path written without its `src/` prefix is planned and does not exist yet.

## Rationale

The config declares every read a page makes. Resolved component by component, each read pays its own
request and its own permission checks, an island reads again what the server has just drawn, and a
page bound to an automation used as a read model waits seconds before the first byte. Nothing is
wrong in such a config: something in the engine has to plan a page's reads as a whole.

So the engine plans them, once, from what the config already says.

## The pattern

```
boot:     decoded page config ──compile──▶ page data plan + region read-set map     (domain)
request:  plan ──run as the caller──▶ head phase ──▶ first byte ──▶ section reads   (application)
                                       │                             │
                                       └─ status (404 / 503)         └─ read-set cache, then the database
response: shell, then sections (streamed), then one page-level data payload         (presentation)
browser:  islands seed the shared query client from the payload; no fetch at mount  (islands)
```

| Piece                                                                                                                                               | Home                                                                                                                                                                                  | Wave |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| Compiler: page bindings → plan (reads merged per table, dependencies on route, caller and other reads, read models), plus the region → read-set map | `domain/models/app/pages/data-plan/` (pure, total over every binding kind)                                                                                                            | 2a   |
| Runner: head phase, then sections; bounded width; `Effect.fn` spans; timeouts                                                                       | `application/use-cases/pages/`                                                                                                                                                        | 2a   |
| Reads                                                                                                                                               | the record and aggregate read use-cases (ADR-054 verdicts), `TableSource`, a `ReadModelRunner`, the `ReadSetCache` ([ADR-070](../decisions/070-read-set-cache-and-identity-stamp.md)) | 2a   |
| Streamed render                                                                                                                                     | `src/presentation/render/page/` (`renderToReadableStream`)                                                                                                                            | 2b   |
| Page-level data payload                                                                                                                             | `presentation/render/page/page-data-payload.tsx`                                                                                                                                      | 2a   |
| Seeding                                                                                                                                             | `presentation/islands/runtime/seed-page-data.ts`                                                                                                                                      | 2a   |
| Batch reads after load                                                                                                                              | `POST /api/reads`: contract `domain/models/api/tables/batch-reads.ts`, route `presentation/api/tables/batch-reads.ts`                                                                 | 1    |
| Server-Timing                                                                                                                                       | `src/infrastructure/telemetry/server-timing-tracer.ts`, `src/infrastructure/server/middleware/server-timing-header.ts` (landed)                                                       | 0    |

### Two phases

The **head phase** holds what decides the status code: visibility, authentication, a page-level
record. It finishes before the first byte. Missing or unreadable record: 404. A read that fails or
times out: 503 with the page shell and a Retry region (never on an empty result, so a 503 reveals
nothing about existence).

**Section reads** run after the first byte. A failed section is an in-section, retryable error;
the status is already sent.

### Depth is the gated proxy for time

The plan knows its **depth**: dependent database round trips on its critical path. A merged
same-table read keeps depth flat as the page grows; a read model of 40 sequential calls has depth 40. Depth, SQL statements per request and requests after load are deterministic, so
`perf:check --counts` gates them against a shrink-only baseline. Time to first byte is reported.

## Enforcement

| Rule                                                                                                                                                          | Held by                                                                                     | From                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------- |
| Every data-bearing component type and binding kind is classified: planned (a compiler case and a unit in the read bound) or not planned (a reason and a home) | Data Plan Coverage (`scripts/drift/check-data-plan-coverage.ts`)                            | enforcing            |
| No loopback read in render                                                                                                                                    | `sovrium/no-loopback-read-in-render`, its suppression list held empty by Data Plan Coverage | enforcing            |
| Bounded parallel width                                                                                                                                        | `sovrium/no-unbounded-promise-fanout` over `src/application/**`                             | now                  |
| E1 to E6 in the runner                                                                                                                                        | the `sovrium/*` Effect rules, `Effect Diagnostics`, `Effect Span Census`                    | now                  |
| No island reads at mount what the server drew; requests after load; depth; bytes                                                                              | `perf:check --counts`                                                                       | shrink-only baseline |
| Server-Timing on signed-in page answers only, detail for administrators                                                                                       | unit test + E2E spec                                                                        | gated                |

## As built

The request half of the diagram above is built, and so are the two phases and the page sent in
parts (next section); the destination-only partial is not. The full record, with its measurements, is ADR-067
"As built: the page data plan". In short, citing DEC-1670 by point:

| What                           | As built                                                                                                                                                                                                 | Ruling                  |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Read bound                     | compiled at boot from the config alone (`data-plan/read-bound-service.ts`): the distinct reads a page can plan, side reads included, capped at 50                                                        | point 38.1              |
| Admission                      | the bound is reserved against the reader's read budget before anything is read or drawn, all or none; the units no read used are released after the draw; a refused page answers 200 with an empty block | points 38.2, 38.4, 38.5 |
| Draw                           | once per request, whatever the admission's outcome                                                                                                                                                       | point 38.3              |
| Deadline                       | one for the plan, 5 s, width 6; a read cut by it is left out and its late answer discarded, its statement is not cancelled                                                                               | points 20, 25           |
| Reader                         | planned reads and the render's own-API reads are answered in process as the reader the page's request resolved: one source of identity; a page drawn without a session reads as a visitor                | points 12, 15           |
| Block                          | `script#sovrium-page-data`, 64 KiB; an answer over it is read after load in one batch                                                                                                                    | points 4, 7             |
| Refusals                       | a `4xx` other than `429` is carried as the `GET` answers it; `5xx`, `429` and a cut read are left out                                                                                                    | point 18                |
| Rows                           | carried once, with the fields the element draws (`fields`) and `envelope=lean`; the same fields on every later read; same rows, union of fields                                                          | points 23, 29, 40       |
| Row count                      | a grid's first page and a figure counting the same rows are one statement within a plan run                                                                                                              | point 39                |
| A refused batch                | each widget shows its rate-limited notice with a Retry; the page asks again once after `Retry-After`                                                                                                     | DEC-1650 Amendment A2   |
| Planned                        | a grid's first page (own table, a view, a switcher's opening view and its views list), a KPI and its sparkline, a chart, a board, a list, a KPI or chart over a system endpoint                          | points 19, 22           |
| Not planned yet                | grouped and feed grids, elements bound to a control, a grid over a system endpoint, gallery, tree, spreadsheet, comments, graph and matrix over tables                                                   | point 19                |
| Decided: read at mount or open | event calendar, timeline, map, message scroller (at mount); a control's options and a drawer's record (on open)                                                                                          | point 19                |
| Static build                   | `sovrium build` runs each plan as a visitor and embeds the block; its pages are exempt from the per-address ceiling and the read budget                                                                  | points 11, 34           |

Adding a case means three edits that land together: the case in
`data-plan/planned-reads-service.ts` (and its dispatcher), its entry in `DATA_PLAN_COVERAGE`,
and its unit in the read bound. Data Plan Coverage fails on any one without the others.

## As built: a page sent in parts

The streaming render of ADR-067 D4 and D5, as built. The design said `renderToReadableStream`, an inert `<template>` per late section
and the existing runtime placing it. None of that was built. What was:

| What                 | As built                                                                                                                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The render           | unchanged: the page is drawn to strings. The page is drawn once with a mark in each late section's place, and each late section is drawn on its own at the same position (`render/page/page-sections.ts`)                                                                             |
| The cut              | the page's document is cut at each mark and at the end of its main region (`presentation/api/pages/page-parts.ts`). A mark is an empty element carrying the request's nonce, matched inside an opening tag only, so no record or author text can be read as one. No mark is ever sent |
| A part               | plain HTML in document order: a segment of the page, preceded (after the first) by the late section that comes before it. The browser draws it where it arrives. No `<template>`, no placement script, no new inline script                                                           |
| Who gets parts       | a signed-in reader asking for a whole document. A visitor's page is sent whole (the page cache keeps it and its entity tag covers every byte), and so are a content-only partial, a static build's page and the console's                                                             |
| When                 | every section and every planned read starts when the head phase ends. The first part waits for the frame's planned reads, then at most 50 ms for the rest (`FIRST_PART_WAIT`): a page ready by then is answered in one piece, exactly as before                                       |
| A late section       | a top-level component of the main region whose rows the server draws from a system source, outside the header, the footer and the leading banners, and holding nothing that decides the status. A page that declares its own main region has none                                     |
| The head phase       | access, redirects and the page's own record settle the status and the headers before the first byte. A refused or redirected page, or one whose own read failed, is answered whole. `HEAD` runs the head phase alone                                                                  |
| Data blocks          | each part ends with the answers of the planned reads its HTML names and no earlier part carried; the page's 64 KiB block ceiling counts every part's answers together, in page order                                                                                                  |
| Islands              | the island runtime's module is named in the first part instead of the last, so each part's islands start when it arrives, from that part's block (`islands/runtime/arriving-parts.ts`, a lazy chunk loaded only by a page sent in parts)                                              |
| Between parts        | one line says the rest is loading; the stylesheet hides it as soon as anything follows it                                                                                                                                                                                             |
| Budget               | as a page sent whole: the read bound is reserved before anything is read or drawn, and the unused units are handed back once the last part is sent or the reader has left                                                                                                             |
| A section that fails | its read gives up at 8 s and draws its error in place; a section not drawn in 9 s (`SECTION_DRAW_DEADLINE`) is sent as its own failure with a Retry opening the same address. The status never changes                                                                                |
| A reader who leaves  | ends the run: nothing more is sent, and the reads still running are interrupted                                                                                                                                                                                                       |

The runner is `application/use-cases/pages/draw-page-parts-with-plan.ts` (it provides nothing and
runs nothing, E1); the answer is `presentation/api/pages/page-parts-answer.ts`.

## Examples

✅ A new data component: a compiler case, a seeded key, a region id.

```typescript
// domain/models/app/pages/data-plan/: one case per binding kind, pure
case 'aggregate':
  return planAggregate(binding, { table: binding.table, region: regionIdOf(node) })
```

✅ An island that starts from the seed and reads only on interaction.

```tsx
const kpi = usePlannedQuery({ key: plan.keyOf(node), meta: { reads: [table], class: 'derived' } })
```

❌ A render resolver reading over HTTP from the app itself.

```typescript
const rows = await fetchSystemPage(c, '/api/automations/sales-overview/webhook') // loopback: refused
```

❌ An island fetching at mount what the server already drew.

```tsx
useEffect(() => {
  fetch(`/api/tables/${id}/aggregate`).then(setValue)
}, [id]) // double read
```

❌ A config option to make it faster.

```yaml
dataSource: { table: deals, refreshMode: live, prefetch: true } # loading design in the config: never
```

## Common pitfalls

- **Putting a status-deciding read in a section.** Once the shell is sent, a 404 is impossible;
  a page-level record belongs to the head phase.
- **An unbounded fan-out "because the config bounds it".** The config is not a width; state one.
- **Seeding with a key the island does not use.** The island then fetches anyway, and the double
  read returns. Keys come from the plan's key builder, never by hand.
- **New inline script for streaming.** A late section is plain HTML sent in document order,
  after the part before it; nothing places it. Do not add a `<template>`, a placement script or
  `renderToReadableStream`: the Content-Security-Policy debt must not grow.
- **Sending a visitor's page in parts.** The page cache keeps a visitor's page whole and its
  entity tag is taken over every byte. Parts are for a signed-in reader's whole document only.
- **Wiring a capability in the page pipeline only.** The mounted console does not go through
  `page-render-pipeline.ts`: `src/presentation/api/admin/mounted-app-routes.ts` calls
  `renderPage` directly. A reader missing there looks like an answer with no rows, so nothing
  fails. Wire it in `mounted-render-options.ts` too, and test it on a console page.
- **Keeping what a write generation cannot follow**: an outside table source, a computed view, the
  clock, a table showing a person or sharing records, any read-model or system-source answer.
  Never kept: [read-set-caching.md](./read-set-caching.md).

## Related

- [ADR-067](../decisions/067-engine-owns-data-loading-page-data-plan.md),
  [ADR-068](../decisions/068-write-refresh-contract-and-engine-navigation.md)
- [islands-data-fetching.md](./islands-data-fetching.md),
  [bounded-database-fan-out.md](./bounded-database-fan-out.md),
  [render-time-component-expansion.md](./render-time-component-expansion.md),
  [effect-conventions.md](./effect-conventions.md)
- [10-layer-communication-patterns.md](../layer-based-architecture/10-layer-communication-patterns.md)
  (the read and write flows)
