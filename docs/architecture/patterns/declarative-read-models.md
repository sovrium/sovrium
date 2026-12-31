# Declarative read models: a named read across tables, run as the caller

**Status**: shipped, both kinds (`query` and `code`). Decision record:
[ADR-071](../decisions/071-declarative-read-models.md), written from DEC-1679 and DEC-1680.
Lane checklist: `.claude/rules/data-loading.md` §7.

**Scope**: the `readModels` root key, its two kinds, the runner that answers one, the
`GET /api/read-models/:name` route and the `dataSource.readModel` binding. The page data plan
that schedules a read model on a page is [page-data-plan.md](./page-data-plan.md); how a write
refreshes one is [write-refresh-contract.md](./write-refresh-contract.md) (the derived row).

## Rationale

A page often needs one answer from several tables. Without a way to declare it, apps bound a
page to a webhook automation through `dataSource.system`: measured on 0.47.1, 1.7 to 8.6 s
before the first byte, 15 of 80 reads failing, a run and a history row per page view, a loopback
request, and the automation reading with its own authority, so the app re-implemented the
reader's permissions in code.

A read model is that read, declared once, named, and **always run as the reader**. The common
cases are a declaration the engine compiles through the records read plan; the rest is code on a
bridge that can only read.

## The pattern

```
config:   readModels[] ──decode──▶ query entry | code entry                    (domain)
request:  name + params ──404 ladder──▶ param check ──▶ run as the caller          (application)
            query: compile ──▶ records read plan ──▶ ≤ 3 statements, both engines
            code:  fresh worker ──▶ read-only bridge (list/read/aggregate as the reader)
response: { rows, pagination } + X-Sovrium-Read-Set                                  (presentation)
page:     dataSource: { readModel, params } ──▶ one binding kind of the page data plan
```

| Piece                                                       | Home                                                                                            |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Schema (`readModels`, both kinds, params)                   | `src/domain/models/app/read-models/`                                                            |
| Binding (`dataSource.readModel`, a KPI's `value`)           | `src/domain/models/app/pages/components/read-model-source.ts`                                   |
| Wire contract                                               | `src/domain/models/api/tables/read-models.ts`                                                   |
| Runner: the 404 ladder, the query compiler, the code bridge | `src/application/use-cases/tables/read-models/`                                                 |
| Route                                                       | `src/presentation/api/tables/read-model-handlers.ts`, folded into `tables` by `API_ROUTE_FOLDS` |
| Batch                                                       | the fifth batchable read of `POST /api/reads`                                                   |
| Manual                                                      | `src/domain/models/app/read-models/read-models.docs.md` (Records section)                       |

### The order of checks

1. Unknown name → `404`.
2. Base table (`query`) unreadable, or none of `reads` (`code`) readable → `404`.
3. `groupBy` on an unreadable field, or a param bound to a condition on one → `404` for that
   reader.
4. Only now the params: a missing required one, a wrong type, an undeclared one → `400` naming
   it.
5. Run. Everything else the reader may not see is **absent**, never refused: a field, every
   metric, rollup and computed column reading it, an include over an unreadable table, rows the
   row rules hide, soft-deleted rows.

A 404 before a 400 is what keeps a param error from confirming that a read model exists.

### The code bridge

An allowlist of record reads (`list`, `read`, `aggregate`) as the reader. A write, `http`, AI,
email, connection or automation call fails the run, naming the action. `reads` is a check against
what the run actually read, never a grant. One fresh worker per run (ADR-050 D1); a failed run is
kept in full under the read model's name, successful runs are counted (DEC-1637), and a `query`
read model writes no run.

## Enforcement

| Rule                                                                       | Held by                                                                   | From |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ---- |
| The property, the route fold and the two vocabulary edges                  | `Layout Drift`, `eslint-plugin-boundaries` (`DOMAIN_CROSS_FEATURE_EDGES`) | now  |
| A fragment beside the schema                                               | `Doc File Presence`                                                       | now  |
| A change to the schema selects the read-model specs                        | `Spec Mapping Coverage`                                                   | now  |
| No freshness key on a read model                                           | `Infrastructure Key Census`, ADR-069                                      | now  |
| The 404 ladder, absence, row rules, the same rows on SQLite and PostgreSQL | `specs/pages/data-loading/read-models/query-read-models.spec.ts`          | now  |
| At most 3 statements beyond identity, flat from 10 to 1,000 rows           | statement-count assertion, `perf:check --counts`                          | now  |
| A non-read action and an undeclared table fail a code run                  | `specs/pages/data-loading/read-models/code-read-models.spec.ts`           | now  |
| Param values bound, never spliced                                          | standing rule S3, Drizzle parameter binding                               | now  |

## Examples

✅ A cross-table answer declared, bound by name.

```yaml
readModels:
  - name: unpaid-by-client
    kind: query
    table: invoices
    where:
      - { field: status, operator: neq, value: paid }
    groupBy: [client]
    metrics:
      - { name: unpaid_total, op: sum, field: amount }
```

```yaml
- type: table
  dataSource: { readModel: unpaid-by-client }
```

❌ A webhook automation that only reads, bound through `dataSource.system`. It still works, and
`sovrium validate` prints a `Warning:` naming the automation, the page and a `readModels` entry
to write instead (DEC-1680).

❌ A `maxAge`, a refresh interval or a cache key on a read model: freshness is the engine's
(ADR-069, ADR-070).

❌ A runner that resolves the reader's permissions itself, or reads with the app's authority: it
goes through the records read plan and the one evaluator (ADR-054), or it is a leak.

## Common pitfalls

- **Checking params before access.** A `400` for a read model the reader may not read confirms it
  exists. The ladder runs first.
- **Refusing instead of omitting.** An unreadable field is absent from the answer, with every
  column derived from it; only a grouping or a param on it makes the whole answer a `404`.
- **Treating `reads` as a grant.** It narrows what a code run may read; it never widens what the
  reader may read.
- **Splicing a param.** A param is a bound value in SQL and a value in `context.params`, never
  text pasted into either.
- **A write control on a read-model binding.** A `form`, an inline edit, a create or a writing row
  action is refused when the config loads.
- **Refusing the grid's own params on an endpoint `dataSource.system` can bind to.** A read model refuses
  a param it does not declare; an endpoint a data component binds to directly must not. The grid adds
  `page` or `cursor`, `limit`, `sort` and `q` to its requests, so a query schema that refuses unknown
  keys (`strictKeys`, decoded with `decodeSafe`) answers 400 and the table draws an error. Declare the
  ones the endpoint implements and tolerate the rest.
- **A statement per row.** An include or a rollup compiled as one query per base row breaks the
  3-statement budget the day a page has 1,000 rows.

## Related

- [ADR-071](../decisions/071-declarative-read-models.md), [ADR-067](../decisions/067-engine-owns-data-loading-page-data-plan.md),
  [ADR-068](../decisions/068-write-refresh-contract-and-engine-navigation.md),
  [ADR-070](../decisions/070-read-set-cache-and-identity-stamp.md),
  [ADR-054](../decisions/054-authorization-verdicts-as-application-use-cases.md),
  [ADR-050](../decisions/050-code-steps-run-off-the-event-loop.md)
- `.claude/rules/data-loading.md` §7, `docs/architecture/claude-md/how-to-change.md` §17
