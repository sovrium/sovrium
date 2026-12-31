# System Rows Template

> **Feature Area**: Pages - Data Components
> **E2E Specs**: `specs/pages/data-components/system-rows-template.spec.ts`
> **Schema**: `src/domain/models/app/pages/page-binding-validation.ts` (family 12 — system row templates are read-only)

---

## Overview

A component bound to `dataSource.system` can clone a child template once per row of a system read, substituting `$record.*`, exactly as a table-bound one does over records.

System rows also reach the browser through **fixed island shapes** — a table's columns, a gallery or kanban card, `list` + `listDisplay.itemTemplate`, a chart, a kpi. A fixed shape cannot mint a per-row `data-testid` or lay a swatch out the way a console page needs; a row template can.

`visibility.record` works on these clones too: it is evaluated as each row is expanded from its template.

---

## US-PAGES-DATA-COMPONENTS-SYSTEM-ROWS-TEMPLATE: System rows template

**As a** developer,
**I want to** clone an arbitrary component template once per row of a system read endpoint,
**so that** a console page over `/api/admin/*` is authored rather than synthesised.

### Configuration

```yaml
components:
  - type: container
    props: { id: role-cards }
    dataSource:
      system: { endpoint: /api/admin/roles, rowsKey: roles, idKey: name }
    children:
      - type: text
        props: { data-testid: role-card-$record.name }
        content: 'Role: $record.name'
```

### What the shape means

The `{ system }` arm of a component-level rows binding reaches the same per-record template expansion as `{ table }`: an SSR-side read of the rows envelope (`rowsKey`), then `$record.*` substitution and `visibility.record` per clone. `$param` is already substituted by the time the binding is read.

### Identity: the caller's credentials, through one fetcher

The read runs on the render path and forwards the **request's own** credentials: rows a visitor may not see never reach a page rendered for them. The seam is `SystemRowsFetcher`, injected from `page-render-pipeline.ts` beside the Hono context, and shared with `page.redirectToFirst` and the select option source.

### A system row template is read-only

It may contain no live submit control, at **any** depth — the same refusal a `specimen` carries, for a related but distinct reason.

A table-bound row template expands over records of a **declared** table: the row has an identity the platform knows, the records API is a write path it owns, and `tables[].fields[].permissions` is enforced on the way through. None of that is true of a system row. It is an arbitrary endpoint's JSON — no table identity, so no field permissions to apply, and no write path the platform can address. A form cloned once per row would be N live submit controls whose targets were interpolated from values the **server** read on the caller's behalf: a write path minted out of a read the caller never made themselves.

### Nesting: a card that lists its OWN rows inside itself

`rowsKey` is **one flat `body[key]` lookup** and `$record.` walks no path into a nested array, so a surface of the form _"one card per subject, listing that subject's own rows"_ nests a second binding: the outer read gives the subjects, and the inner one gives each subject its rows.

The inner binding is the same `{ system }` shape. The expansion pass reaches it **after** the outer substitution has run, so a reference to the outer row is already a literal by the time the inner endpoint is read.

Three things that must hold, and one that must not:

- **The inner read happens per outer row.** Two cards over two different tables list two different sets of rows; neither shows the other's.
- **Inside the inner template the inner record REPLACES the outer**, it does not merge with it. A merged scope resolves a field of either row, which makes a colliding field name silently ambiguous; a replaced one resolves only the inner. The outer row stays available everywhere else in the card, which is where a heading naming the subject belongs. Observability needs a field each row shape carries ALONE — `route` on the inner, `count` on the outer — because the endpoint's two shapes both carry `name` with the same value and it could not tell the two readings apart.
- **The reference goes in `system.query`, never in `system.endpoint`.** That is a deliberate narrowing, not an omission. The read is same-origin and runs on the render path, so a row value assembled into an endpoint PATH is a traversal surface with no encoding that is right for every part of a path. A query VALUE has one: `withStaticQuery` already percent-encodes each one, so a value carrying `&` or `../` cannot add a second parameter or address another endpoint. A query is what a subject's rows are asked with anyway — `/api/admin/design-system/usage?subject=component&name=<one>`.
- **A THIRD level is refused at decode.** Not degraded at render — a page that silently drew fewer rows than it declared would be a config lying about its own output.

#### The N+1 is real, and it is accepted only at depth 2

The reads are sequential on the render path and they multiply. An outer read of N rows where each clone carries an inner binding costs **1 + N** reads before a byte of HTML is written, and the outer expansion is itself bounded at 1,000 rows — so the worst case a two-level page can reach is 1,001 sequential reads.

That is accepted at two levels because the per-row read is the page's whole purpose: the N reads are N _different_ reads, and there is no cheaper spelling of the same page. It is refused at three because N x M is a render-latency and page-weight cliff an author cannot see coming from the config.

The bound is on **depth** rather than on cost because cost is not decidable at decode time: decode knows the shape of a binding and nothing about how many rows an endpoint will answer with. The only honest static question is how many levels the author wrote.

#### Why `code.contentFrom` is refused where this is bounded

Family 14 refuses a `contentFrom` block inside a row template outright, and the two rules do not disagree. A `contentFrom` has a **non-nested spelling** — bind the endpoint once, outside the template — so the expensive form buys nothing. A nested rows template has none. Where a cheaper spelling of the same page exists, the expensive one is refused; where none does, it is bounded instead.

### One read per source and query, per render (`-009`, `-010`)

`rowsKey` lets several sections read different keys of one answer. Within one render, sections whose `dataSource.system` names the same endpoint with the same resolved query share one call, and each reads its own key of the answer. A different query is a different call. Nothing is kept between two requests: the shared answer lives for one render only, so a change is seen on the next view (DEC-1651).

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                   | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SYSTEM-ROWS-TEMPLATE-001 | The template is cloned once per row with `$record` substituted                                                                                                              | ✅     |
| APP-PAGES-SYSTEM-ROWS-TEMPLATE-002 | Each clone mints its own props from its row                                                                                                                                 | ✅     |
| APP-PAGES-SYSTEM-ROWS-TEMPLATE-003 | The rows are rendered SERVER-side, not fetched by an island                                                                                                                 | ✅     |
| APP-PAGES-SYSTEM-ROWS-TEMPLATE-004 | The read borrows the CALLER's credentials                                                                                                                                   | ✅     |
| APP-PAGES-SYSTEM-ROWS-TEMPLATE-005 | A live submit control inside the template is refused at boot                                                                                                                | ✅     |
| APP-PAGES-SYSTEM-ROWS-TEMPLATE-006 | An endpoint answering with no rows renders no rows, never the template                                                                                                      | ✅     |
| APP-PAGES-SYSTEM-ROWS-TEMPLATE-007 | A template inside a template expands per outer row, the inner record shadowing the outer                                                                                    | ✅     |
| APP-PAGES-SYSTEM-ROWS-TEMPLATE-008 | A THIRD level of nesting is refused at boot, naming the fan-out                                                                                                             | ✅     |
| APP-PAGES-SYSTEM-ROWS-TEMPLATE-009 | Sections bound to the same system endpoint and the same query call it once per render, each reading its own key of the one answer, and a different query calls it once more | ✅     |
| APP-PAGES-SYSTEM-ROWS-TEMPLATE-010 | Two requests for the same page each call the endpoint afresh: nothing read for one render is kept for the next                                                              | ✅     |

### Implementation Notes

- **`-004` asserts both sides**: the administrator DOES see the row, and a plain caller sees none.
- **`-001` asserts both halves**: the clone COUNT proves expansion happened, and the absence of the raw `$record.name` token proves substitution ran.
- **The read-only refusal is scoped by two structural facts and no type list** — the node binds `dataSource.system`, and it has `children` — so a `table` or a `chart` over the same endpoint is never read by it, and it cannot go stale into a false refusal.

### Implementation References

- **Expansion pass**: `src/presentation/render/resolve/data-source-rows.ts` → `expandDataSourceChildren`; `src/presentation/render/resolve/data-source-modes.ts` → `resolveListMode`
- **Identity seam**: `src/presentation/render/resolve/first-object-redirect-resolver.ts` → `SystemRowsFetcher`; implementation beside the Hono context in `src/presentation/api/pages/page-render-pipeline.ts`
- **Decode rules**: `src/domain/models/app/pages/page-binding-validation.ts` → family 12; `src/domain/models/app/pages/component-rule-validation.ts` → family 15 (`systemRowTemplateDepthViolations`, `MAX_SYSTEM_ROW_TEMPLATE_DEPTH`)
- **Nesting pass**: `src/presentation/render/resolve/system-rows-template-resolver.ts` → `mapNode`, `expandTemplate`
- **Substitution**: `src/presentation/render/resolve/record-substitution.ts` → `substituteRecordInDataSource` (reaches `system.query`), `RECORD_SUBSTITUTION_OWN_KEYS`
- **Encoding**: `src/presentation/render/resolve/system-rows-template-resolver.ts` → `withStaticQuery`
- **Precedent for the refusal**: `src/domain/models/app/pages/components/component-types/specialty/specimen-refusal.ts`
- **E2E Spec**: `specs/pages/data-components/system-rows-template.spec.ts`

### Regression Test

| Spec ID                                     | Workflow                                                                                                                                                                                           | Status |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SYSTEM-ROWS-TEMPLATE-REGRESSION` | An arbitrary row template clones per row with per-row props on the caller's credentials, nests one level so each card lists its own rows, and refuses both a live submit control and a third level | `[ ]`  |

---

## Coverage Summary

| User Story                                    | Title                | Spec Count | Status   |
| --------------------------------------------- | -------------------- | ---------- | -------- |
| US-PAGES-DATA-COMPONENTS-SYSTEM-ROWS-TEMPLATE | System rows template | 10         | Complete |
| **Total**                                     |                      | **10**     |          |
