# Query Read Models

> **Feature Area**: Pages - Data Loading
> **Schema**: `src/domain/models/app/read-models/read-model.ts` and `read-model-query.ts` (the `readModels` root key and its `query` kind), `src/domain/models/api/tables/read-models.ts` (the answer)
> **API Routes**: `GET /api/read-models/:name`

## US-PAGES-DATA-LOADING-READ-MODELS-QUERY-READ-MODELS: A read across tables declared once, read with each reader's permissions

> **Status**: `[x]` Complete. Decision DEC-1679.

**As a** developer whose pages show figures and lists computed from several tables,
**I want to** declare that read once, as a named query over a base table, its linked records, its groups and its figures,
**so that** every component and API caller gets it in a few database statements, and each reader sees only the rows and columns her own permissions let her read.

### How It Works

A read model of kind `query` is declared at the root of the config, never written as SQL:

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
      - { name: invoice_count, op: count }
    sort: [{ field: unpaid_total, direction: desc }]

  - name: client-overview
    kind: query
    params:
      - { name: country, type: text }
    table: clients
    fields: [name, country]
    include:
      - {
          field: projects,
          as: open_projects,
          fields: [title],
          where: [{ field: status, operator: eq, value: open }],
        }
      - { field: invoices, as: billing, metrics: [{ name: unpaid, op: sum, field: amount }] }
    computed:
      - { name: label, formula: "CONCAT(name, ' (', country, ')')" }
    where:
      - { field: country, operator: eq, value: $params.country }
```

`GET /api/read-models/unpaid-by-client` answers `{ rows, pagination }`, read as the caller. The keys:

| Key        | What it says                                                                                                                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `table`    | The base table. A reader who may not read it gets a 404, the answer an unknown name gets.                                                                                                      |
| `fields`   | Base fields to answer, one column each.                                                                                                                                                        |
| `include`  | Linked records through a relationship field, many-to-many too: their `fields` (an object for one link, a list of at most 100 for several) or `metrics` (a per-record rollup over all of them). |
| `computed` | A column from the formula language over the base record's fields.                                                                                                                              |
| `where`    | Conditions, all of them, in the page filter vocabulary. A value is a literal, `$params.<name>` or `$currentUser.<path>`; `between` and `in` take a list written in the config.                 |
| `groupBy`  | One to three fields, a date field optionally by `day`, `week` (from Monday), `month`, `quarter` or `year`: one row per group. A date-time is cut in the instance's time zone.                  |
| `metrics`  | `count`, `sum`, `avg`, `min`, `max`, `p50` to `p99`: per group, or one row of totals without `groupBy`.                                                                                        |
| `sort`     | The declared order. A reader may ask another for her visit with `?sort=<column>:asc`.                                                                                                          |
| `limit`    | At most this many rows in all.                                                                                                                                                                 |
| `params`   | Typed inputs (`text`, `number`, `date`, `boolean`, `id`), given as query parameters and bound as values.                                                                                       |

**Permissions are the reader's.** The table's read grant, its row rules, its field permissions and soft deletion apply on the base table and on each included table, exactly as on the records API, a visitor of an app with no sign-in included. A field the reader may not read is absent, with every metric and computed column that reads it; an include over a table she may not read is absent; a figure counts only rows she may read. Grouping by a field she may not read, or filtering it on a param she gives, answers her a 404. A condition the author wrote on such a field applies to her rows as written, as a view's filter does, and `sovrium validate` names it.

**Ids and links read as on the records API.** A record id and a to-one link read as the string id, and a link whose field declares a `displayField` carries its label under `_display` when the reader may read it.

**What it costs.** At most 3 SQL statements beyond the caller's identity, whatever the number of rows, on SQLite and PostgreSQL alike. An include lists at most 100 linked records per row, and `offset` stops at 10,000. No run is written: a query read model is a read, not an automation.

**What the author does not say.** How often the answer is read again, how long it is kept, how it is batched: there is no such key. The engine keeps an answer per reader until a write reaches a table it read.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                            | Status |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-READ-MODELS-QUERY-001        | A grouped read model answers an admin one row per client with the client's unpaid total and invoice count, in the declared order, with a pagination block                                                            | ✅     |
| API-READ-MODELS-QUERY-002        | A read model over clients answers each client's fields, its open projects as a list of their titles, its unpaid total as a rollup and a computed label                                                               | ✅     |
| API-READ-MODELS-QUERY-003        | A member's grouped and rolled-up figures count only the invoices her row rule lets her read, while an admin's count every invoice                                                                                    | ✅     |
| API-READ-MODELS-QUERY-004        | A field a member may not read is absent from her rows, and so are the metric and the computed column that read it, while an admin's rows carry all three                                                             | ✅     |
| API-READ-MODELS-QUERY-005        | A read model whose base table the member may not read answers her the same 404 as an unknown name, even with a param of the wrong type, while an admin reads it                                                      | ✅     |
| API-READ-MODELS-QUERY-006        | An include over a table the member may not read is absent from her rows while the rest of each row is answered                                                                                                       | ✅     |
| API-READ-MODELS-QUERY-007        | A read model grouping by a field the member may not read answers her a 404 and an admin its groups                                                                                                                   | ✅     |
| API-READ-MODELS-QUERY-008        | A required param left out, a param of the wrong type and a param the read model does not declare are each refused 400 with a body naming the param                                                                   | ✅     |
| API-READ-MODELS-QUERY-009        | An optional param left out drops the condition that reads it, and a param holding SQL text is compared as a value: it matches no row and every table is still there                                                  | ✅     |
| API-READ-MODELS-QUERY-010        | A condition on `$currentUser.id` answers each signed-in person her own invoices only                                                                                                                                 | ✅     |
| API-READ-MODELS-QUERY-011        | `limit` and `offset` page through the rows within the declared limit, `sort` reorders them by a column of the answer, and a sort on a column she may not read is refused like a sort on a column that does not exist | ✅     |
| API-READ-MODELS-QUERY-012        | A grouped read model and a read model with two includes each answer in at most 3 statements more than a single-record read of their base table costs, the same count for 10 base rows as for 1,000                   | ✅     |
| API-READ-MODELS-QUERY-013        | On SQLite the grouped read model, the client overview and a monthly grouping answer exactly the rows PostgreSQL answers                                                                                              | ✅     |
| API-READ-MODELS-QUERY-014        | In an app with no sign-in a visitor reads a read model over a public table, and gets a 404 for one whose base table the app keeps to a role                                                                          | ✅     |
| API-READ-MODELS-QUERY-015        | `sovrium validate` refuses a read model naming a table, a field, a relationship or a param that does not exist, naming the read model and the key, and accepts the same config once they exist                       | ✅     |
| API-READ-MODELS-QUERY-016        | `sovrium validate` refuses a sum over a text field, a metric without its field, fields beside metrics without a grouping, a reserved param name, two columns of one name and a formula reading another table         | ✅     |
| API-READ-MODELS-QUERY-017        | The answer names in `X-Sovrium-Read-Set` the tables it read that the caller may read, never an included table she may not read                                                                                       | ✅     |
| API-READ-MODELS-QUERY-018        | Reading a query read model writes nothing to the run history                                                                                                                                                         | ✅     |
| API-READ-MODELS-QUERY-019        | The app's API reference documents `GET /api/read-models/{name}` with its 200, 400 and 404 answers                                                                                                                    | ✅     |
| API-READ-MODELS-QUERY-020        | A condition the author wrote on the margin a member may not read keeps only the member's invoices it admits, and never shows him the margin, while an admin's rows are all those it admits                           | ✅     |
| API-READ-MODELS-QUERY-021        | `sovrium validate` names a read model whose condition, or whose include's condition, reads a field some of its readers may not read, and still loads the config                                                      | ✅     |
| API-READ-MODELS-QUERY-022        | `sovrium validate` refuses a param or the reader as the value of a `between` or an `in` condition, naming the operator and the value, and accepts a range written as two conditions with their own params            | ✅     |
| API-READ-MODELS-QUERY-023        | An include through a many-to-many link lists each deal's consultants and rolls up their headcount and cost, and a member gets the same teams without the day rates he may not read                                   | ✅     |
| API-READ-MODELS-QUERY-024        | A date-time is bucketed by day and by week in the instance's time zone, a week starting on Monday, and a date as written, with the same buckets on PostgreSQL and SQLite                                             | ✅     |
| API-READ-MODELS-QUERY-025        | A record id and a to-one link, listed or grouped, read as the string ids the records API answers, with the link's label under `_display` as the records API gives it                                                 | ✅     |
| API-READ-MODELS-QUERY-026        | An include lists at most the first 100 linked records of a row while a rollup counts all of them, and an offset beyond 10,000 is refused 400 naming it                                                               | ✅     |
| API-READ-MODELS-QUERY-027        | On SQLite a grouped read model and a read model with two includes each answer in at most 3 statements more than a single-record read, the same count for 1,000 rows as for a few                                     | ✅     |
| API-READ-MODELS-QUERY-028        | In an app with no sign-in a visitor's read model answers the rows and fields the records API answers her under the table's row rule and field permissions, and its figures count only those rows                     | ✅     |
| API-READ-MODELS-QUERY-029        | `sovrium validate` refuses a query read model over a table served from an outside database, and a code read model whose reads name one, naming the read model and the table                                          | ✅     |
| API-READ-MODELS-QUERY-030        | `sovrium validate` warns about a date-time field naming a time zone that does not exist, naming the table, the field and the zone, and the config still loads                                                        | ✅     |
| API-READ-MODELS-QUERY-REGRESSION | A declared read across tables answers each reader what her permissions allow, cheaply and alike on both engines                                                                                                      | ✅     |

### Not in this story

- **Code read models** and their read-only bridge: [Code read models](code-read-models.md).
- **Binding a read model to a component**, and the `validate` hint on webhook automations used as page sources: [Read model bindings](read-model-bindings.md).
- **Keeping answers between requests** is the read-set cache's (ADR-070); a read model only declares what it reads.
- **Raw SQL.** Refused by design: an output column must trace to a field whose grant the engine can check.

### Implementation References

- **Decision**: DEC-1679 (`docs/user-stories/decisions.md`); architecture record ADR-071.
- **Schema**: `src/domain/models/app/read-models/`; **wire contract**: `src/domain/models/api/tables/read-models.ts`.
- **Runner**: a read-model use-case under the tables use-cases, compiling through the records read plan (`read-access-plan-service.ts`, `row-level-read-filter.ts`) with Drizzle parameter binding only.
- **Inspiration**: Airtable's lookups and rollups, Baserow's and NocoDB's lookup and rollup fields (figures over linked records), Retool's per-screen queries, Supabase's views and their `security_invoker` lesson: a read across tables must run as the reader.
- **E2E Spec**: `specs/pages/data-loading/read-models/query-read-models.spec.ts`
