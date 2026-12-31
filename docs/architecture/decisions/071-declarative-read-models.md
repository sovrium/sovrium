# ADR 071: Declarative Read Models, and What Becomes of `dataSource.system`

**Status**: Accepted
**Date**: 2026-11-27
**Decision Makers**: Architecture Review
**Related**: DEC-1679 (declarative read models) · DEC-1680 (`dataSource.system` kept, a validate hint) · DEC-1637 (read-only webhook runs, how they are counted) · DEC-1650 (batched reads) · DEC-1666 (access resolved once per request) · [ADR-067](./067-engine-owns-data-loading-page-data-plan.md) (the page data plan; its Consequences left this question to this record) · [ADR-068](./068-write-refresh-contract-and-engine-navigation.md) D2 (`X-Sovrium-Read-Set`) · [ADR-069](./069-schema-declares-business-engine-owns-mechanics.md) (no freshness key in the schema) · [ADR-070](./070-read-set-cache-and-identity-stamp.md) (the read-set cache) · [ADR-054](./054-authorization-verdicts-as-application-use-cases.md) (the one authorisation evaluator) · [ADR-050](./050-code-steps-run-off-the-event-loop.md) (code steps in workers) · [ADR-039](./039-config-stability-on-0x.md) (config stability) · `docs/architecture/patterns/declarative-read-models.md` · `.claude/rules/data-loading.md` §7

> **How paths are written here.** A path starting with `src/` or `scripts/` exists today. A path
> written WITHOUT that prefix (`application/use-cases/tables/read-models/`) is planned: it is
> the home this record assigns, and it does not exist until its wave lands.

---

## Context

A page often needs one answer computed from several tables: each client with its unpaid total,
the pipeline per owner, a project with its open tasks. Today a component binds one table; a
lookup or rollup field answers the same for every reader and must be declared on the table;
`record/aggregate` exists only inside an automation. So apps built their cross-table screens as
**webhook automations bound through `dataSource.system`**.

Such a page takes seconds before the first byte: each read pays an automation run, a step
history and a loopback request. And an automation reads **with its own authority**, so the
app has to express the reader's permissions a second time, in code.

The vocabulary compared (DEC-1679): Airtable answers with lookups and rollups on the table;
Retool with a query per screen plus JavaScript transformers, permissions left to the database
account; Supabase with SQL views and functions, which run as their owner unless declared
`security_invoker`, the classic leak; Baserow and NocoDB with views and lookup and rollup
fields. Two lessons are kept: **a cross-table read runs as the reader**, and **a declarative form
covers the common cases, so code is the exception**.

ADR-067 left "what becomes of `dataSource.system` → automation" to this record.

### What the branch holds today

- The schema: `src/domain/models/app/read-models/` (`read-model.ts`, `read-model-query.ts`,
  `read-model-code.ts`, with the manual fragment `read-models.docs.md`), the root key
  `readModels` in `src/domain/models/app/app.ts`, the binding
  `src/domain/models/app/pages/components/read-model-source.ts`, and the wire contract
  `src/domain/models/api/tables/read-models.ts`.
- The layout law: `read-models` is an AppSchema property (`DOMAIN_PROPERTY_SLUGS`), and the
  `/api/read-models` route group folds into `tables` with the contract home `read-models`
  (`API_ROUTE_FOLDS`, `eslint/layout.ts`).
- No runner, no route, no compiler: the RED specs under `specs/pages/data-loading/read-models/`
  wait for them.

## Decision

### D1 — One root key, two kinds

`readModels` is a list of named entries, each with a `kind`: `query` or `code`. A name is
lowercase letters, digits and `-`, starts with a letter, is at most 64 characters, and is unique
in the list. A failed `code` run is listed under the read model's name in the run history, so a
read model may not share its name with an automation. An entry may carry a `description`.

### D2 — The `query` kind is declared, never SQL

Keys: `table` (the base table), `fields`, `include` (linked records through a relationship field
of the base table, answering `fields` or per-row `metrics`), `computed` (an output column in the
formula language over the base record), `where` (AND of conditions in the page filter
vocabulary), `groupBy` (one to three base fields, a date optionally bucketed by `day`, `week`,
`month`, `quarter` or `year`), `metrics` (`count`, `sum`, `avg`, `min`, `max`, `p50`, `p75`,
`p90`, `p95`, `p99`), `sort` and `limit`. **Every output column traces to a field of a table
whose grant the engine can check.** `fields` and `metrics` mix only under a `groupBy`; metrics
alone answer one row of totals.

The query compiles through the **records read plan**, never around it. It answers in **at most 3
SQL statements beyond the caller's identity**, the same for 10 base rows as for 1,000, on SQLite
and PostgreSQL alike, and the two engines answer the same rows.

### D3 — The `code` kind runs on a read-only bridge

Keys: `reads` (the tables it reads, at least one) and `code` (an `execute(context)` returning a
list of rows or one row). The bridge offers record reads (`list`, `read`, `aggregate`) **as the
reader**; a write, an `http` call, an AI call, an email, a connection or an automation call is
refused and fails the run, naming the action. The bridge is an **allowlist**: an action the
classification does not name as a read is refused.

**`reads` is a check, not a grant.** A run that reads a table `reads` does not name fails, naming
the table; naming a table in `reads` gives the reader nothing she did not already have. This is
the stance of ADR-070 D4 (the read set is observed): the observed reads are what the cache keys
on, and `reads` only refuses a run that went further than it said.

**One fresh worker per run** (ADR-050 D1), with the engine's own time ceiling. A worker pool is
added only by amending ADR-050, on a measured start-up above 50 ms at p95 in the compiled binary.

**Runs.** A failed run is always kept in the run history in full. Successful runs are counted as
DEC-1637 counts read-only runs, never one history row per page view. A `query` read model writes
no run at all.

### D4 — Params are typed and bound as values

`params` lists `{ name, type, required, default }`, `type` among `text`, `number`, `date`,
`boolean` and `id`. A query reads one as `$params.<name>` in a `where` value; code reads
`context.params`. A value is checked against its type and **bound as a value, never spliced into
SQL or code** (standing rule S3). An absent optional param with no default drops the conditions
that read it, so one read model serves the filtered and the unfiltered list. `limit`, `offset`
and `sort` are reserved and refused as param names. A `where` value may also be
`$currentUser.<path>`, as on a page filter.

### D5 — Execution is always as the caller, through the one evaluator

Every read model runs **as the reader**, through the records read plan and the one authorisation
evaluator (ADR-054). There is no app authority and no service account.

**The 404 ladder**, checked in this order, and **before any param is checked** (a 404 before a
400, so a param error never confirms that a read model exists):

1. An unknown name answers `404`.
2. A `query` read model whose base table the reader may not read answers `404`; a `code` read
   model answers `404` when the reader may read none of its `reads`.
3. A `groupBy` on a field the reader may not read, or a param bound to a condition on such a
   field, answers `404` for that reader, since every row or every answer would reveal its values.

Only then is a bad param a `400` naming it.

**Absence, not refusal, for everything else.** Row rules apply on the base table and on each
included table; metrics count only rows the reader may read; soft-deleted rows never count. A
field the reader may not read is **absent** from the answer, and so is every metric, rollup and
computed column that reads it. An include whose table the reader may not read is absent. An
anonymous visitor reads a read model only when every table it reads grants visitors a read.

### D6 — The wire contract

`GET /api/read-models/:name`, the params as query parameters, plus the reserved `limit` (1 to
100, default 20, never above the declared `limit`), `offset` and `sort` (`<column>:asc|desc`, a
column of the answer the reader may read; the declared `sort` otherwise; ties broken by record
id). It answers `{ rows, pagination }`. A row of an ungrouped query keeps its base record's `id`
(`id` is reserved as a column name); a grouped row has none. A failed `code` run answers `500`
through `sanitizeError` (E5).

The answer carries **`X-Sovrium-Read-Set`** like every read (ADR-068 D2), and the batch endpoint
of DEC-1650 (`POST /api/reads`) accepts a read model as its **fifth batchable read**. The route
lives in `presentation/api/tables/`, its contract in `src/domain/models/api/tables/read-models.ts`.

### D7 — No freshness key, ever

No `maxAge`, refresh, timeout or cache key exists or will (ADR-069). The read-set cache
(ADR-070) keeps an answer per permission fingerprint until a write reaches a table it read, or
its ceiling. A `code` run that did anything but read records is never cached.

### D8 — The binding

`dataSource: { readModel: <name>, params: { … } }` on a `table`, `list`, `gallery`, `kanban`,
`event-calendar`, `timeline`, `chart`, `kpi` and a server-drawn `container` row template. A
`kpi` names the column it shows with `value` in its `dataSource`. A param value is a literal, `$param.<segment>` of
the page path or `$currentUser.<path>`. The component draws the answer's columns by name.

**A read model is read-only**: a `form` never accepts one, and a table bound to one offers no
inline edit, no create and no row action that writes. Unknown names, undeclared or missing
required params, columns the answer does not have and write controls are refused when the config
loads. In the page data plan (ADR-067) a read-model binding is one more binding kind the compiler
is total over.

### D9 — `dataSource.system` stays; a hint, not a deprecation (DEC-1680)

`dataSource.system` and `systemSources` stay, **unchanged and not deprecated**: they bind to
endpoints (the operator console's grids, an approval inbox, a function endpoint computing from
outside data), and an endpoint is not a cross-table read of the app's own tables.

`sovrium validate` prints one `Warning:` line (exit 0) for each webhook automation that a page's
`system` source reads, inline or through `systemSources`, and whose every step only reads
records, runs code, checks a condition or answers the webhook (DEC-1637's read-only
classification, judged on the config). The line names the automation, the page and the
replacement, a `readModels` entry. An automation that writes, sends, calls a connection or asks
an AI gets no hint. `sovrium start` prints nothing new. The repository's own templates move their
read-only automation sources to `readModels`, so the hint is zero on everything this repository
ships.

**Reopening condition.** A deprecation of "a page source that is a read-only webhook automation
of the same app" may be proposed under ADR-039's normal rule (deprecated first, refused no
earlier than the next minor release) once read models have shipped in one release **and** the
hint's census over the repository's templates and the hosted apps it can see is zero. It is not
scheduled.

### D10 — Placement

| Concern                     | Home                                                                              |
| --------------------------- | --------------------------------------------------------------------------------- |
| Schema (property directory) | `src/domain/models/app/read-models/`                                              |
| Binding                     | `src/domain/models/app/pages/components/read-model-source.ts`                     |
| Wire contract               | `src/domain/models/api/tables/read-models.ts` (route fold `read-models → tables`) |
| Runner, both kinds          | `application/use-cases/tables/read-models/`                                       |
| Route                       | `presentation/api/tables/`                                                        |
| Manual                      | `src/domain/models/app/read-models/read-models.docs.md`, an article of Records    |

The schema reuses the page filter vocabulary and the aggregate op list across two measured
cross-feature edges (`read-models -> pages`, `read-models -> automations`,
`eslint/boundaries.config.ts`). That vocabulary is the records read language rather than a
feature-free helper, so the frozen kernel is not its home; both edges leave when it moves under
`tables/`, as one `read-models -> tables` edge.

## Alternatives refused (DEC-1679 (a)–(i), DEC-1680 (a)–(d))

- **Raw SQL read models.** An output could not be traced to a granted source, and the
  engine-portable compiler would be bypassed.
- **Running with the app's own authority, as automations do.** It is the Supabase
  security-definer leak by construction.
- **A code-only kind.** The common cases would pay a worker per read and ship code nobody can
  check offline.
- **A query-only kind.** Some reads (a score across three tables with business rules) are code by
  nature, and the automation workaround would stay.
- **`maxAge` or refresh keys.** Freshness is the engine's (ADR-069); the read-set cache owns it
  (ADR-070).
- **Read models as table views** (`tables[].views`). A view belongs to one table and has no
  params.
- **A GraphQL endpoint.** Out of scope for the page data path (plan decision 9).
- **A worker pool now.** Deferred to ADR-050's measured amendment (D3).
- **Folding read models into `systemSources`.** The catalog names endpoints; a read model names a
  read.
- **Deprecating `dataSource.system`.** Most of its uses are endpoints a read model cannot
  replace.
- **Deprecating the automation pattern now.** A deprecation pointing at a replacement that has
  not shipped in a release names a fix nobody can apply.
- **Refusing the pattern at load.** It would stop apps that boot today, the breakage ADR-039
  exists to prevent.
- **A hint at boot as well.** A boot log nobody reads, repeated on every start; `validate` is
  where an author looks.

## Gates

| Gate                            | Enforces                                                                           | Kind                                    | Starts                      |
| ------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------- | --------------------------- |
| Layout Drift, boundaries        | D10: the property, the route fold, the two vocabulary edges                        | drift check, ESLint                     | now                         |
| Doc File Presence               | D10: the fragment beside the schema                                                | drift check                             | now                         |
| Spec Mapping Coverage           | the schema maps to `specs/pages/data-loading/read-models/`                         | drift check                             | now                         |
| Read models, both engines       | D2, D5, D6: the 404 ladder, absence, row rules, same rows on SQLite and PostgreSQL | E2E specs                               | with the implementing lanes |
| Statements per query read model | D2: at most 3 beyond identity, flat from 10 to 1,000 rows                          | statement-count assertion, `perf:check` | with the query-kind lane    |
| Code bridge                     | D3: a non-read action and an undeclared table fail the run, naming it              | E2E specs                               | with the code-kind lane     |
| Validate hint                   | D9: one `Warning:` per read-only automation source, exit 0                         | E2E spec                                | with the binding lane       |

## Consequences

- A cross-table page reads in one planned, permission-checked read with no run, no history row
  and no loopback, and the app no longer re-implements the reader's permissions.
- Read models join the page data plan and the read-set cache as one more binding kind; the
  derived-refresh row of ADR-068 already covers them.
- An automation used as a read model keeps working, cheaper, with a hint in
  `validate`.
- Two cross-feature edges are bought with an exit condition (D10); moving the records read
  vocabulary under `tables/` is a refactor for `codebase-refactor-auditor`, not part of this
  record.

## Review

**Review date**: 2027-05-27.
