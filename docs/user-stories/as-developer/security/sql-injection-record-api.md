# SQL Injection: Record-API Value Paths

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/infrastructure/database/table-queries/mutation-helpers/column-value-encoding.ts`, `src/infrastructure/database/sql/sql-utils.ts`, `src/infrastructure/database/table-queries/filter-operators.ts`, `src/infrastructure/database/table-queries/query-helpers/aggregation-helpers.ts`
> **E2E Specs**: `specs/security/sql-injection-record-api.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A value sent to the records API is data, whatever it holds: it is stored as
written and no part of it runs as SQL. The specs of this story submit the
payloads through the records API itself. The value-fidelity test of a text field
(`APP-TABLES-FIELD-SINGLE-LINE-TEXT-008`) writes to the database directly, so it
proves the round trip and nothing about injection.

### Scope: values, not identifiers

Identifier-path injection — a filter **field** becoming a SQL identifier — is
already genuinely covered by
`specs/automations/actions/record/filter-fields.spec.ts` and is deliberately not
duplicated. This story covers the **value** path.

### How values actually reach SQL

| Path                                                   | Mechanism                                                                                                                                                           | Bound?                   |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Record CREATE — scalar field value                     | `sql\`${value}\`` (`column-value-encoding.ts:77`), INSERT assembled at `create-record-helpers.ts:153`                                                               | **Yes**                  |
| Record UPDATE — scalar field value                     | `sql\`${sql.identifier(key)} = ${encodeColumnValue(...)}\`` (`update-helpers.ts:56-60`)                                                                             | **Yes**                  |
| Record CREATE/UPDATE — **object or array** field value | `bindJsonb` (`sql/sql-utils.ts:43-47`) and `bindTextArray` (`:61-67`): one bound parameter cast to `jsonb` or `text[]` on Postgres                                  | **Yes**                  |
| LIST `filter` operand                                  | `sql\`${column} ${sql.raw(op)} ${value}\`` (`filter-operators.ts:320`); `IN` binds per element (`:276-281`)                                                         | **Yes**                  |
| LIST `?q=` search term                                 | Desugars to a `contains` filter over server-derived columns (`list-records-search.ts:108-118`); the whole `%term%` pattern is bound (`filter-operators.ts:221-228`) | **Yes**                  |
| LIST `sort` field                                      | `"${field}"` interpolated into `sql.raw` (`aggregation-helpers.ts:316-337`)                                                                                         | **No — allowlist-gated** |

An array or an object is a bound parameter like every other value. `bindJsonb`
binds the JSON as text and casts it (`$1::text::jsonb`), because a string bound
straight to `$1::jsonb` is JSON-encoded a second time by bun-sql; `bindTextArray`
passes the array through `sql.param`, which bun-sql encodes as a PostgreSQL array
(`$1::text[]`). `escapeSqlString` is used for DDL generation only: no
caller-supplied **value** on the record API becomes SQL text.

`sort` is the equivalent surface on the read path, and it is gated twice: a
schema-membership allowlist at the route (`tables/sort-validation.ts:82-137`)
and a `^[a-z_][a-z0-9_]*$` regex that throws (`shared/validation.ts:33-40`).

### Why every spec runs on both dialects

A deliberate deviation from `dialect-parameterize.ts`'s "wrap only
`@regression`" default, on the same grounds as the filter-fields specs — and
here the reason is unusually concrete: **the JSON and array path emits
different SQL text per engine**. `bindJsonb` produces `$1::text::jsonb` on
Postgres and a plain bound `?` holding the JSON text on SQLite; `bindTextArray`
produces `$1::text[]` on Postgres and a bound `?` holding a JSON array string on
SQLite; and array-column introspection is skipped entirely on SQLite
(`column-value-encoding.ts:128`), so every array value there takes the JSON
branch instead. A Postgres-only run would leave the zero-config **default**
engine unchecked on the value path whose casts and encoding differ the most
between the two.

The filter path adds a second reason: SQLite resolves an unknown double-quoted
identifier to a string **literal** rather than erroring, turning a predicate
into a tautology that matches every row.

---

## US-SECURITY-SQL-INJECTION-RECORD-API: A payload submitted through the record API is stored as text and never executed

**As a** developer deploying a Sovrium app whose records API is reachable by
untrusted callers,
**I want to** have every caller-supplied value — record field values, filter
operands, search terms and sort parameters — reach the database as data rather
than as SQL,
**so that** an attacker cannot read, alter or destroy data by crafting a value.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                             | Status |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-SQLI-001        | A statement-splice payload submitted as a text field value is stored verbatim and executes nothing                    | ✅     |
| API-SECURITY-SQLI-002        | The same payload submitted through a record UPDATE reaches the SET clause without splicing                            | ✅     |
| API-SECURITY-SQLI-003        | A payload inside a JSON object or a text-array element is bound as data and stored verbatim                           | ✅     |
| API-SECURITY-SQLI-004        | A filter operand is bound, matching the payload literally rather than becoming a predicate                            | ✅     |
| API-SECURITY-SQLI-005        | A `?q=` search term is bound as a literal pattern, with its wildcards inert                                           | ✅     |
| API-SECURITY-SQLI-006        | An injected sort field is refused by the allowlist rather than reaching the ORDER BY clause                           | ✅     |
| API-SECURITY-SQLI-REGRESSION | An attacker submitting statement-splice payloads through every record-API value path stores text and executes nothing | ✅     |

### Implementation Notes

- **Every payload is submitted raw over HTTP.** Nothing in the spec file
  hand-escapes anything.
- **The verbatim round-trip is the load-bearing oracle.** "The table still
  exists" holds trivially against a build that rejected the write, dropped the
  field, or 500-ed. Each test therefore also asserts the payload comes back
  byte-identical; a value that comes back altered is itself a defect, since
  something is string-munging user input.
- **The survival check asserts an exact row count, not a floor.** A spliced
  `DELETE` or `TRUNCATE` leaves the table standing with its columns intact, and
  only the count reveals it.
- **`API-SECURITY-SQLI-003` nests its payloads** at several depths inside the
  JSON object, because an escaper applied to the top-level string only would
  miss them.
  string only would miss them.
- **The filter and search criteria each carry a negative control** alongside
  their positive one. Without the pair, "the filter did not match everything"
  would also hold against a filter that matched nothing or 500-ed into an empty
  list — and the tautology failure mode SQLite produces is exactly the one a
  single-sided assertion cannot see.
- **`rich-text` payloads deliberately contain no angle brackets.** It is the one
  field type the write path sanitises (`record-rules.ts:107-127`), so markup
  would legitimately not round-trip; SQL metacharacters are untouched by that
  sanitiser and must survive intact.

### Implementation References

- **Scalar / JSON / array bind branches**: `src/infrastructure/database/table-queries/mutation-helpers/column-value-encoding.ts:56-78`
- **JSON and array binders**: `src/infrastructure/database/sql/sql-utils.ts:43-47` (`bindJsonb`), `:61-67` (`bindTextArray`)
- **INSERT assembly**: `src/infrastructure/database/table-queries/mutation-helpers/create-record-helpers.ts:76-85`, `:153`
- **UPDATE SET clause**: `src/infrastructure/database/table-queries/mutation-helpers/update-helpers.ts:56-60`
- **Filter fragments**: `src/infrastructure/database/table-queries/filter-operators.ts:221-228`, `:276-281`, `:320`
- **Search desugaring**: `src/presentation/api/tables/list-records-search.ts:36-71`, `:108-118`
- **Sort allowlist**: `src/presentation/api/tables/sort-validation.ts:82-137`; interpolation at `src/infrastructure/database/table-queries/query-helpers/aggregation-helpers.ts:316-337`
- **Identifier-path sibling (not duplicated here)**: `specs/automations/actions/record/filter-fields.spec.ts`
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (standing rule S3)

---

## Regression Tests

| Spec ID                        | Workflow                                                                                             | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------- | ------ |
| `API-SECURITY-SQLI-REGRESSION` | Statement-splice payloads through create, update, JSON/array values, filter, search and sort in turn | ✅     |

---

## Coverage Summary

| User Story                           | Title                                                                           | Spec Count              | Status  |
| ------------------------------------ | ------------------------------------------------------------------------------- | ----------------------- | ------- |
| US-SECURITY-SQL-INJECTION-RECORD-API | A payload submitted through the record API is stored as text and never executed | 6 @spec + 1 @regression | Covered |
| **Total**                            |                                                                                 | **7 tests**             |         |
