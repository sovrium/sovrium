# Record Action: List

> **Feature Area**: Automations - Record Action - List
> **Schema**: `src/domain/models/app/automations/actions/record/list.ts`

## US-AUTOMATIONS-ACTIONS-RECORD-LIST: List Records

**As a** developer,
**I want to** configure a record list action with ordering, paging and field selection,
**so that** an automation can fetch a known set of rows in a known order instead of an arbitrary
first match.

### Overview

`list` is the set-shaped read. It takes an optional `filter` (omit it and every non-deleted row of
the table is returned) plus four controls:

| Prop     | Shape                                     | Meaning                                                          |
| -------- | ----------------------------------------- | ---------------------------------------------------------------- |
| `filter` | condition group                           | Which rows. Omitted = every non-deleted row.                     |
| `sort`   | non-empty array of `{ field, direction }` | In what order. Multiple keys break ties, applied in array order. |
| `limit`  | integer `1‥10000`                         | How many. A **page size** — it truncates.                        |
| `offset` | integer `>= 0`                            | How far in to start.                                             |
| `fields` | non-empty array of field names            | Which columns come back in the payload.                          |

`list` returns the same `{ record, records }` envelope as [`read`](read.md), so `{{step.records}}` and `{{step.record.x}}` both work.

### Deterministic paging — the implicit `id ASC` tiebreaker

Whenever pagination is applied, `id ASC` is appended as the **final** `ORDER BY` key. This is not
only for the no-`sort` case: ties _inside_ a supplied sort duplicate or skip rows across a page
boundary just as readily as no sort at all, so a **total** order is the actual requirement.

| Config                                         | Emitted ordering                     |
| ---------------------------------------------- | ------------------------------------ |
| no `sort`, `offset: 10`                        | `ORDER BY "id" ASC` … `OFFSET 10`    |
| `sort: [{ field: priority, direction: desc }]` | `ORDER BY "priority" DESC, "id" ASC` |

The emitted SQL therefore carries a sort key the author did not write. That is deliberate — see
**DEC-110** — and it is why `offset` without `sort` is accepted rather than refused.

### `limit` means the opposite of `limit` on `batchDelete`

One word, two opposite meanings:

- **`limit` on `list` is a page size.** It truncates. Ten matching rows with `limit: 3` returns three
  rows and a successful run.
- **`limit` on `batchDelete` is a safety threshold.** Exceeding it **fails the run** and deletes
  nothing.

The bound (`1‥10000`) is deliberately identical to `batchDelete`'s so one number means one thing
repo-wide, but the behaviour on exceeding it is not.

### `fields` is a projection, not a permission

`fields` says which columns the step reads and hands over. It grants nothing: what a run may read is decided by the run's reader, the app for a triggered run and the person for a run started by hand (`-017`).

### Configuration

```yaml
tables:
  - name: tasks
    fields:
      - { name: title, type: single-line-text }
      - { name: priority, type: number }
      - { name: status, type: single-select, options: [urgent, normal, low] }

automations:
  - name: daily-digest
    trigger:
      type: cron
      expression: '0 8 * * *'
    actions:
      # Top 10 open tasks, highest priority first, ties broken by title.
      - name: topTasks
        type: record
        operator: list
        props:
          table: tasks
          filter:
            conditions:
              - field: status
                operator: notEquals
                value: low
          sort:
            - { field: priority, direction: desc }
            - { field: title, direction: asc }
          limit: 10
          fields: [title, priority, status]

      # Second page of the same ordering.
      - name: nextTasks
        type: record
        operator: list
        props:
          table: tasks
          sort:
            - { field: priority, direction: desc }
          limit: 10
          offset: 10
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                           | Status |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-RECORD-LIST-001        | `list` returns every row matching `filter` (exact count and contents)                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-002        | `sort` with `direction: desc` returns rows in descending field order                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-003        | A second `sort` key breaks ties within the first key's groups, in array order                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-004        | `limit: N` returns exactly the FIRST N rows under the active sort                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-005        | `offset: N` returns the page after the first N, disjoint from and contiguous with page 1                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-006        | `limit` outside 1–10000 is rejected at config decode                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-007        | An empty `sort: []` is rejected at config decode                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-008        | `offset` without `sort` pages deterministically: page 2 shares no row with page 1                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-009        | `list` without `filter` returns every non-deleted row of the table                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-010        | Sorting a `single-select` field orders by declared option index, not alphabetically                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-011        | `offset` without `limit` paginates correctly on both SQLite and PostgreSQL                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-012        | `fields` returns the requested keys plus `id`, `createdAt` and `updatedAt`, and no other user column                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-013        | An empty `fields: []` is rejected at config decode                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-014        | `fields` naming a `lookup` or `formula` column returns its computed value                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-015        | A `user` field on each listed record reads as the person (`id`, `name`, `email`), and the field itself still renders as the account id                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-016        | Listing many records owned by many people expands every owner in one lookup, not one per record                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-017        | A run started by someone who may not read the `user` field carries neither the account id nor the person                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-018        | A non-admin who starts a run sees each listed person's address masked; the run still mails the full address                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-019        | `fields` is the read itself: a `user` field not named costs no lookup of the people it holds                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-020        | `fields` is the read itself: a `relationship` field not named costs no read of the records it links                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-021        | A `filter` with operator `in` keeps exactly the rows whose value is one of the list, written in the config or arriving with the request as one whole template                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-022        | A `filter` with operator `notIn` leaves out the listed values, a row with no value is kept by neither `in` nor `notIn`, and a single value is a list of one                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-023        | A `filter` with operator `notContains` keeps the rows whose value does not contain the text, never the rows equal to it                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-024        | `matches` in a record step's `filter` is refused at config decode, naming the operator, while `matches` in a branch condition stays accepted                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-025        | A list value on an operator that compares one value is refused at config decode, naming `in` and `notIn` as the operators that take a list                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-026        | A list filled by the request that holds anything but plain values (an object, a nested list) fails the step naming the operator, and returns no rows                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-030        | On both engines, a `filter` on a multi-select compares the options each row holds: `equals` and `in` keep the rows holding the option, `notEquals` and `notIn` the rows holding others only, and a row holding none is kept by neither              | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-REGRESSION | Developer filters, orders, pages and trims a table from one automation run                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-027        | A `user` field on each listed record carries the owner's saved language as `get-session` reads it (`{{steps.<step>.records.0.owner.language}}`), and none for an owner who saved none                                                               | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-028        | A code step that lists records 20 times in one webhook run costs that request between 1 and 2 statements per call beyond what the same run costs with no call: who the caller is (ban, role, teams, grants) is read once per run, not once per call | ✅     |
| APP-AUTOMATION-ACTION-RECORD-LIST-029        | A person whose role changes between two runs of a code step reads under her new role in the next run: who the caller is is never carried from one run to the next                                                                                   | ✅     |

### One reading of the caller per run (`-028`, `-029`, DEC-1637)

A record call checks who is asking before it reads: whether the caller is banned, her role, her teams and the records assigned to her. On a database reached over the network every statement is a round trip, so the caller is read once per run, when the run's first record call needs it, and reused by every later call of the same run. Two bounds keep that safe:

- **Never across runs.** The next run reads her again (`-029`): a role granted or withdrawn applies from the next run.
- **At most 30 seconds inside one run.** A run longer than that reads her again before its next call, so a grant withdrawn while a long run is still working stops applying within 30 seconds. The bound is held by the unit test of the per-run reading, which advances a test clock rather than waiting.

`-028` counts the statements a request issued through `SOVRIUM_DB_QUERY_HEADER=on`. The step answers each of its worker's calls inside the request's count, so the header sees every one of them.

### The owner's language (`-027`, DEC-1369)

An expanded `user` field carries `language` beside `id`, `name` and `email`, read as `get-session` reads the account's saved language (`fr` saved reads `fr-FR`); an owner who saved none has no `language`, and the reference renders empty. As for the other members, it is expanded only when the run's reader kept the field.

### User fields read as the person (DEC-371, `-015` … `-017`)

A `user` field on a listed record is handed over the way a record trigger hands it over: the person,
with `id`, `name` and `email`, while the field itself still renders as the account id
(`{{steps.list.records.0.owner}}` is the id, `{{steps.list.records.0.owner.email}}` the address).
The whole output carries the person at the top level and under `fields`. The people are read in one
lookup for the whole list, and only for the fields the run's reader may read: a field hidden from
the person who started the run is absent, id and person alike. `record/read` follows the same rule
(`APP-AUTOMATION-ACTION-RECORD-READ-004`).

What the run's detail SHOWS is narrower than what the run READ (`-018`): a reader who is not an
admin and sees a run because she started it by hand is shown each person with the address masked the
way the user picker masks it (`l•••@example.com`), in the run detail and in the run lists. The id
and the name stay, and the run itself receives the full address, so an email step can write to
`{{steps.list.records.0.owner.email}}`. An admin sees the address whole.

### `fields` is the projection (`-019`, `-020`)

`fields` is the projection: the statement selects the requested columns, plus what the read itself
needs — `id`, `created_at`, `updated_at`, the soft-delete column, and every column the run's read
scope judges a row by (an owner column under an owner-scoped read). A field that is not named is
neither read nor resolved. The payload follows the rule of `-012`.

The two criteria compare two runs of the same automation shape over the same rows, one naming the
field and one not, by the statements each request issued (`SOVRIUM_DB_QUERY_HEADER=on`): naming the
field must cost more than leaving it out.

### The filter vocabulary (`-021` … `-025`, DEC-946)

A record step's `filter` is compiled into the database query, so it can only offer what the query can say. The same filter drives `record/update`, `record/delete` and the batch operators. The vocabulary is the records API's, plus the text negation:

- `in` and `notIn`, as the records API reads them: the value is a list — written in the config, or
  one whole `{{template}}` the request fills — and a single value is a list of one. Every member
  must be a plain value (text, number, true/false, null): a list the request fills with an object or
  a nested list fails the step naming the operator (`-026`). A row with no
  value is kept by neither, so `in` and `notIn` partition the rows that have one.
- `notContains` keeps the rows whose value does not contain the text, the rows with no value
  included (an empty value contains nothing), with the same case rule as `contains`.
- `matches` is refused in a record filter at config decode: neither engine evaluates the pattern the
  way a branch does, and a filter must never quietly test something else. It is available in branch
  and `filter/continue` conditions, which run in the automation.
- A list on an operator that compares one value (`equals: [a, b]`) is refused at config decode,
  pointing at `in` and `notIn`.

There are no short spellings (`lt`, `gte`): one operator has one name, and the names are the records
API's.

### Implementation Notes

**`-011` must run under `eachDialect`.** SQLite rejects a bare `OFFSET` — the clause has to emit the
`LIMIT -1 OFFSET n` sentinel — and the E2E suite defaults to PostgreSQL.

**`-010` is what proves `app` is threaded into the handler.** Without the app config,
`buildSortClause` cannot see the `single-select` option list and silently orders alphabetically
instead of by declared option index — a quiet wrong answer, not an error.

**`-012`: a trim keeps the record's timestamps, because the API's does.** The records API's
`?fields=` keeps `createdAt`/`updatedAt` on the envelope whatever is requested, and a template
author should not have to learn which surface they are in. One rule holds on both: **the requested
keys, plus `id`, `createdAt` and `updatedAt`, and no other user column.** A `list` step hands over
the records API's record — a string `id`, camelCase timestamps, and every kept column both at the
top level and under `fields` — so the trim holds in both places. Omitting a timestamp is a silent
loss rather than an error, which is why it is pinned by a criterion instead of left to the handler.

**`-014` is the load-bearing projection test.** It fails if the projection's exclusion predicate is
built on `shouldCreateDatabaseColumn`, which returns `false` for `lookup`/`rollup`/`count` even
though those ARE columns on the view being read.

**Ordering test data must contain no NULLs in any sorted column.** SQLite puts NULLs first on ASC and
PostgreSQL puts them last; seeding one would silently pin the specs to a single engine.

**Sort-field safety.** A `sort[].field` is templated, so it reaches SQL as an identifier exactly as a
filter field does. It is refused by the same two-layer check — see
[filter-fields.md](filter-fields.md), `FILTER-FIELDS-008` / `-009`.

**Structured `sort` compiles to the port's existing `sort?: string`** via a small encoding helper, so the repository port needs nothing of its own for ordering.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/record/list.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/record/record.ts` (`handleRecordList`)
- **Projection (`-019`, `-020`)**: `listForRun` in `src/application/use-cases/automations/action-handlers/record/read-scope.ts` passes `columns` to `listRecords` (`src/infrastructure/database/table-queries/crud/crud-read.ts`)
- **Sort compilation**: `src/infrastructure/database/table-queries/query-helpers/aggregation-helpers.ts` (`buildOrderByClause`, `buildSortClause`)
- **Decision record**: **DEC-110** (`docs/user-stories/decisions.md`)
- **E2E Spec**: `specs/automations/actions/record/list.spec.ts`
