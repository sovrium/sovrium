# Views

> **Feature Area**: Tables - Views
> **Schema**: `src/domain/models/app/tables/views/index.ts`
> **API Routes**: `GET /api/tables/:tableId/views`, `GET /api/tables/:tableId/views/:viewId`
> **E2E Specs**: `specs/tables/views/`

---

## Overview

Views in Sovrium provide saved configurations of filters, sorts, field visibility, and grouping. They allow users to create multiple perspectives on the same data without duplicating the underlying records.

---

## US-TABLES-VIEWS-001: View Definition Schema and Sorting

**As a** developer,
**I want to** define multiple views for a table with validated schemas, field visibility, grouping, and sort order,
**so that** users can switch between different perspectives of the data and an invalid view declaration is refused before the app starts.

Filter semantics — which records a condition admits, how `and`/`or` groups compose and nest, and
which filters are refused at boot — live in the sibling
[US-TABLES-VIEWS-FILTERING](#us-tables-views-filtering-view-filtering-conditions-and-groups).

### Configuration

```yaml
tables:
  - id: 1
    name: tasks
    fields:
      - id: 1
        name: title
        type: text
      - id: 2
        name: status
        type: single-select
        options: [todo, in_progress, done]
      - id: 3
        name: priority
        type: number
      - id: 4
        name: created_at
        type: datetime
    views:
      - id: 1
        name: All Tasks
        isDefault: true
      - id: 2
        name: Active Tasks
        filters:
          field: status
          operator: in
          value: [todo, in_progress]
      - id: 3
        name: High Priority
        filters:
          field: priority
          operator: greaterThanOrEqual
          value: 3
        sorts:
          - field: priority
            direction: desc
      - id: 4
        name: Pending Orders
        filters:
          and:
            - field: status
              operator: equals
              value: pending
            - field: created_at
              operator: greaterThanOrEqual
              value: '2024-01-01'
      - id: 7
        name: Large or High Priority Orders
        filters:
          or:
            - field: total
              operator: greaterThanOrEqual
              value: 1000
            - field: priority
              operator: equals
              value: high
      - id: 5
        name: By Price (Low to High)
        sorts:
          - field: price
            direction: asc
      - id: 6
        name: Newest First
        sorts:
          - field: created_at
            direction: desc
          - field: name
            direction: asc # Secondary sort
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                      | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-VIEWS-003               | View sort configuration is applied to query                                                    | ✅     |
| APP-TABLES-VIEWS-004               | View groupBy configuration aggregates records by field                                         | ✅     |
| APP-TABLES-VIEWS-005               | View field visibility configuration limits returned columns                                    | ✅     |
| APP-TABLES-VIEWS-006               | Default view configuration is applied when no view specified                                   | ✅     |
| APP-TABLES-VIEWS-007               | Multiple default views in the same table are rejected at boot                                  | ✅     |
| APP-TABLES-VIEWS-008               | View with empty name is rejected                                                               | ✅     |
| APP-TABLES-VIEW-001                | View schema is valid when all properties are valid                                             | ✅     |
| APP-TABLES-VIEW-002                | View schema fails with pattern mismatch for name                                               | ✅     |
| APP-TABLES-VIEW-003                | View schema is applied automatically on table creation                                         | ✅     |
| APP-TABLES-VIEW-004                | View schema rejects duplicate view IDs                                                         | ✅     |
| APP-TABLES-VIEW-SORTS-001          | A single-field ascending sort orders the view's records from lowest to highest                 | ✅     |
| APP-TABLES-VIEW-SORTS-002          | A single-field sort with descending direction orders records from highest to lowest            | ✅     |
| APP-TABLES-VIEW-SORTS-003          | Sorts by multiple fields order records by the first field, with the second field breaking ties | ✅     |
| APP-TABLES-VIEW-SORTS-004          | Invalid sort field returns validation error                                                    | ✅     |
| APP-TABLES-VIEW-SORTS-005          | A view declaring both groupBy and sorts orders by groupBy alone; the sort key is suppressed    | ✅     |
| APP-TABLES-VIEWS-CONFIG-REGRESSION | Developer defines views with schema, grouping, and sorting                                     | ✅     |

### Implementation References

- Spec file: [`specs/tables/views/view-definition-schema-and-sorting.spec.ts`](../../../../specs/tables/views/view-definition-schema-and-sorting.spec.ts)
- Schema: `src/domain/models/app/tables/views/index.ts`

---

## US-TABLES-VIEWS-FILTERING: View Filtering Conditions and Groups

**As a** developer declaring a `filters` block on a view,
**I want to** have each operator admit exactly the records it names and `and`/`or` groups compose and nest as written,
**so that** a view is a trustworthy slice of the table rather than a filter that quietly matches the wrong rows — or is dropped entirely.

Its sibling
[US-TABLES-VIEWS-001](#us-tables-views-001-view-definition-schema-and-sorting)
owns declaring a view at all — schema validity, default-view selection, field visibility, groupBy and
sorts. This story owns what a declared filter **means**: per-operator record admission, group
composition and nesting, the filters that are refused at boot, and the guarantee that the compiled
filter reaches the database identically on SQLite and PostgreSQL.

`APP-TABLES-VIEWS-009` and `-010` are cross-dialect (`eachDialect`) because filter compilation is the
seam where the two engines' SQL builders diverge: a filter shape dropped on one engine returns a
full, unfiltered table with no error anywhere.

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                                                                                                                                                                         | Status |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-VIEWS-001                            | View filter is applied when querying records                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-TABLES-VIEWS-002                            | Multiple filter conditions are combined with AND operator                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-VIEW-CONDITION-001                   | Condition passes only matching records (eq operator)                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-VIEW-CONDITION-002                   | Condition passes records in value list (in operator)                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-VIEW-CONDITION-003                   | Condition passes only greater than values (gt operator)                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-VIEW-CONDITION-004                   | The `isEmpty` operator passes only records where the field is null or empty                                                                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-VIEW-CONDITION-005                   | Condition passes records not equal to value (neq operator)                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-VIEW-CONDITION-006                   | `contains`, `startsWith` and `endsWith` read `%`, `_` and `\` in their value as the characters themselves, never as wildcards or an escape                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-VIEW-FILTERS-001                     | Filters with an AND operator and multiple conditions include only records matching all conditions                                                                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-VIEW-FILTERS-002                     | Filters with an OR operator include records matching at least one condition                                                                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-VIEW-FILTERS-003                     | A single-condition group filters records using the default AND operator                                                                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-VIEW-FILTERS-004                     | A filter referencing a non-existent field is rejected at boot                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-VIEW-FILTERS-005                     | A filter whose operator is invalid for the field type is rejected at boot                                                                                                                                                                                                                                                                                         | ✅     |
| APP-TABLES-VIEW-FILTERS-006                     | A view that explicitly filters by `deleted_at` returns only deleted records                                                                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-VIEWS-009                            | A bare condition, rather than an `and`/`or` group, filters the view                                                                                                                                                                                                                                                                                               | ✅     |
| APP-TABLES-VIEWS-010                            | A filter group holding another group preserves the grouping                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-TABLES-VIEWS-FILTERING-REGRESSION           | Developer filters a view with conditions and nested groups                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-TABLES-VIEWS-019                            | On both engines, an `isEmpty` view filter lists a record whose value is missing, empty text, an empty list or an empty object, and `isNotEmpty` lists every other, including an object whose key holds null and a list holding a null                                                                                                                             | ✅     |
| APP-TABLES-VIEWS-EMPTY-RULE-REGRESSION          | A view lists the rows the one empty rule calls empty, on either engine                                                                                                                                                                                                                                                                                            | [ ]    |
| APP-TABLES-VIEWS-020                            | On both engines, a `notIn` view filter lists the records whose value is none of the listed values, and leaves out a record with no value, as SQL's `NOT IN` does                                                                                                                                                                                                  | ✅     |
| APP-TABLES-VIEWS-NOT-IN-REGRESSION              | A view leaves out the listed values with `notIn`, on either engine                                                                                                                                                                                                                                                                                                | [ ]    |
| APP-TABLES-VIEWS-021                            | On both engines, an `isEmpty` view filter written without a `value` lists only the records whose field is empty, exactly as it does with `value: null`                                                                                                                                                                                                            | ✅     |
| APP-TABLES-VIEWS-022                            | On both engines, an `isNotEmpty` view filter written without a `value` lists only the records whose field holds a value                                                                                                                                                                                                                                           | ✅     |
| APP-TABLES-VIEWS-023                            | On both engines, an `and` or `or` group holding a condition written without a `value` applies that condition rather than dropping it                                                                                                                                                                                                                              | ✅     |
| APP-TABLES-VIEWS-VALUELESS-CONDITION-REGRESSION | A view applies `isEmpty` and `isNotEmpty` written without a `value`, on either engine                                                                                                                                                                                                                                                                             | [ ]    |
| APP-TABLES-VIEWS-024                            | On both engines, a view filter comparing a checkbox with `1`, `0`, `true`, `"true"` or `"f"` lists the ticked or the unticked records, alone or inside a group                                                                                                                                                                                                    | ✅     |
| APP-TABLES-VIEWS-025                            | On both engines, the `filters` of a count or a rollup comparing a checkbox with `1` or `"true"` count and sum only the ticked related records                                                                                                                                                                                                                     | ✅     |
| APP-TABLES-VIEWS-CHECKBOX-LITERAL-REGRESSION    | A view, a count and a rollup read a checkbox literal as yes or no, on either engine                                                                                                                                                                                                                                                                               | [ ]    |
| APP-TABLES-VIEWS-026                            | A view filtered on `owner equals $currentUser.id` serves each reader the rows they own, an admin included, through `?view=` and through the view's records route                                                                                                                                                                                                  | ✅     |
| APP-TABLES-VIEWS-027                            | A view whose `or` names the reader as owner or among the collaborators of a multi-value user field serves the rows either side admits                                                                                                                                                                                                                             | ✅     |
| APP-TABLES-VIEWS-028                            | On both engines, a view whose filter is `contains` on a `user` field holding several people starts, and lists exactly the records whose list holds that person, never one whose list merely holds an id containing it as text; `contains` on a single-person `user` field or a text field keeps its case-folded text match                                        | ✅     |
| APP-TABLES-VIEWS-029                            | On both engines, a count whose `filters` use `contains` on a `user` field holding several people counts only the related records whose list holds that person                                                                                                                                                                                                     | ✅     |
| APP-TABLES-VIEWS-030                            | On both engines, the copy of a view the database holds, whose filter names the reader (`$currentUser.id`), lists no record: neither the records the other conditions alone would admit, nor a record whose value is the reference written as text                                                                                                                 | ✅     |
| APP-TABLES-VIEWS-034                            | A view filtered on `$today` or `$today+7d` lists the records of the day it is read, through `?view=` and the view's records route                                                                                                                                                                                                                                 | ✅     |
| APP-TABLES-VIEWS-035                            | On both engines, a view filtered on `$now-1h` lists the records of the hour before the request                                                                                                                                                                                                                                                                    | ✅     |
| APP-TABLES-VIEWS-036                            | On both engines, the copy of a view the database holds reads a relative date against the database's clock each time it is queried, never as the text `$today`                                                                                                                                                                                                     | ✅     |
| APP-TABLES-VIEWS-037                            | A view filter value that claims to be a relative date and is not one (`$today+1m`) is refused by `sovrium validate` and at start, naming the view, the value and the tokens that exist; the calendar written with `$today` and `$today+7d` validates and starts                                                                                                   | ✅     |
| APP-TABLES-VIEWS-038                            | On SQLite, a public view of a table only signed-in members read, filtered on `$today` with `greaterThanOrEqual` or `notEquals`, lists to a visitor exactly the records its filter admits; the table and `?view=` answer 401                                                                                                                                       | ✅     |
| APP-TABLES-VIEWS-039                            | On both engines, the `filters` of a count, a rollup and a lookup read a relative date when the record is read, through the table's read view and the records API alike                                                                                                                                                                                            | ✅     |
| APP-TABLES-VIEWS-040                            | A count, rollup or lookup filter value that claims to be a relative date and is not one is refused by `sovrium validate` and at start, naming the table, the field, the value and the tokens that exist; without that field the app starts                                                                                                                        | ✅     |
| APP-TABLES-VIEWS-041                            | A view reads `$today` as the instance's day through its records route on both engines; its PostgreSQL database copy reads the day in that zone, while the SQLite copy keeps the UTC day                                                                                                                                                                           | ✅     |
| APP-TABLES-VIEWS-042                            | On both engines, a public view comparing a multi-select compares the options each record holds: `equals` and `in` list the records holding the option, alone or among others, `notEquals` and `notIn` the records holding others only, and a record holding none is in no such view, whatever the field is called; the database copy of the view answers the same | ✅     |
| APP-TABLES-VIEWS-043                            | On both engines, a view read by a signed-in role and comparing a `user` field that holds several people compares the people it names, by the same rule                                                                                                                                                                                                            | ✅     |
| APP-TABLES-VIEWS-044                            | On both engines, a public view comparing a many-to-many relationship compares the records it links, by the same rule, whether or not its reader may read the linked table; a record with no link is in no such view                                                                                                                                               | ✅     |
| APP-TABLES-VIEWS-045                            | On both engines, the `filters` of a count comparing a multi-select or a `user` field holding several people compare the values each related record holds, by the same rule                                                                                                                                                                                        | ✅     |

### A relative date in a view filter (`-034` … `-040`)

A view filter takes the relative dates a page filter and the records API take: `$today`, `$today±Nd`, `$today±Nw`, `$startOfMonth`, `$startOfNextMonth`, `$now` and `$now±N` in minutes, hours, days or weeks. Each is resolved when the view's rows are read for someone, against that request's clock: through `?view=`, the view's records route, a page or chart bound to the view, its live feed, a view emailed as a file, a printed view, an AI summary of the view, the choices a relationship field offers through `selection.view`, and the conditions of the view's colour rules.

The copy of the view the database holds for SQL clients is created once, at boot; it reads the token against the database's own clock each time it is queried, rather than freezing the day the server started. Which day `$today` names is the instance's (DEC-1699): the day of `SOVRIUM_TIMEZONE`, else UTC, for a request by every door. On PostgreSQL the database copy reads the day in that zone too; SQLite has no named-zone date function, so its copy keeps the UTC day (`-041`). The criteria `-034` to `-040` are read at 15:30 UTC so that they hold either way.

A value that starts like a relative date and is not one of these tokens is refused by `sovrium validate`, `sovrium start` and `sovrium build`, naming the tokens that exist (DEC-1814). A record automation watching such a view for records entering it reads the date at the write, as the view would read it at that instant; a record that comes into the view only because the days pass starts nothing (`APP-AUTOMATION-TRIGGER-RECORD-038`). A view lists only the records its filter admits, whoever reads it and by whichever door: a public view of a members-only table included, under every operator, and under a value outside the grammar, which admits none (`-038`). Pointers: `viewFiltersForReader` in `src/domain/models/app/tables/views/view-read-service.ts` (every read of a view's rows goes through it), `generateWhereClause` in `src/infrastructure/database/views/view-generators.ts` (the database copy), and the grammar in `src/domain/models/app/pages/components/relative-date-filter.ts`.

### A relative date in a count, rollup or lookup filter (`-039`, `-040`)

The `filters` of a `count`, `rollup` or `lookup` field share the view filter's schema, and with it the relative dates. These fields are not stored: they are computed each time the record is read, in the table's read view and, for a reader whose permissions narrow the related rows, in the records API's own query. A token there is therefore read when the record is read, like a view's: against the database's own clock in UTC in the read view, against the request's clock in the records API, never against the day of the last write. A value outside the grammar is refused, as in a view. Pointers: `compileRelationalFilter` in `src/infrastructure/database/lookup/lookup-view-helpers.ts`, which reuses the database expressions of `src/infrastructure/database/views/relative-date-ddl.ts`, and the request-time narrowing in `src/application/use-cases/tables/lookup-read-masks.ts`, `link-count-narrowing.ts` and `many-to-many-lookup-narrowing.ts`.

### Comparing a field that holds several values (`-042` … `-045`)

A multi-select, a `user` field with `allowMultiple: true` and a many-to-many relationship hold a list. A comparison reads the values in it, never the list as one value:

| Operator             | Empty field, never set or emptied | Field holding one value                      | Field holding several values     |
| -------------------- | --------------------------------- | -------------------------------------------- | -------------------------------- |
| `equals`, `in`       | not listed                        | listed when it is one of the compared values | listed when at least one is      |
| `notEquals`, `notIn` | not listed                        | listed when it is none of them               | listed only when none of them is |

A field holding one value already follows the first two columns (`-020`). The rule is the same for `filters` on a count, a rollup or a lookup, for the records API (`API-TABLES-RECORDS-LIST-117`, `-118`), for a page's own list (`APP-PAGES-DATA-101`), for a record step in an automation (`APP-AUTOMATION-ACTION-RECORD-LIST-030`) and for row rules (`APP-TABLES-ROW-MEMBERSHIP-017` … `-021`). A view is part of the app, so it compares the links as they are stored, whoever reads it: the same view never lists two readers different records because of the linked table (DEC-2032). Pointers: `src/infrastructure/database/table-queries/filter-operators.ts`, `filter-ddl-text.ts`, and `listMemberFragmentOn` in `server-operator-fragment.ts`, which already answers « the list holds this value ».

### `contains` on several people is membership (`-028`, `-029`)

A `user` field with `allowMultiple: true` stores a list of account ids. The records API `?filter=`, row rules, page data sources and automation filters read `contains` on it as « the list holds this person », and so do a view, a count's filter and a read through `?view=`. Views have no negated `contains`; a records-API `?filter=` has one. Pointer: `handlePatternOperator` in `src/infrastructure/database/table-queries/filter-operators.ts`, reached from `src/infrastructure/database/views/view-generators.ts` and `src/infrastructure/database/lookup/lookup-view-helpers.ts`; the membership test the other paths share is in `src/domain/models/app/tables/user-list-field-service.ts`.

### The database's copy of a view naming the reader (`-030`)

A view is also created in the database once, at boot, when there is no reader. Reads through `?view=` and the view's records route make `$currentUser.id` the reader's own (`-026`); the stored copy can only answer « nobody ». Its condition must therefore compile to one no record satisfies, and never be dropped: dropping it widens `open AND mine` to every open record, and an `or` whose every side names the reader to the whole table. Pointer: `generateWhereClause` in `src/infrastructure/database/views/view-generators.ts` and `compileFilterTree` in `src/infrastructure/database/table-queries/filter-tree.ts`, which leaves an empty group out.

### A number or a word compared with a checkbox reads as yes or no (`-024`, `-025`)

A checkbox is a real boolean on PostgreSQL and `1`/`0` on SQLite. Page filters and row gates read these literals through the field (DEC-471); views and relational filters read them the same way, as does the records API JSON `?filter` (`API-TABLES-RECORDS-LIST-077`): `true`, `1`, `"true"`, `"1"` and `"t"` mean ticked, `false`, `0`, `"false"`, `"0"` and `"f"` unticked. Pointer: `generateSqlCondition` in `src/infrastructure/database/table-queries/filter-operators.ts`, reached from `src/infrastructure/database/views/view-generators.ts` and `src/infrastructure/database/lookup/lookup-view-helpers.ts`; the one reading is `fieldLiteralOf` in `src/domain/models/app/tables/condition-operators.ts`.

### A condition written without a `value` is still a condition (`-021`..`-023`)

The manual says `isEmpty` and `isNotEmpty` take no `value`, and the schema accepts a condition without the key. A view filter compiles exactly as the `filters` of a lookup, rollup or count do, through one shared group walker. Pointer: `compileFilterNode` in `src/infrastructure/database/views/view-generators.ts` and `compileRelationalFilter` in `src/infrastructure/database/lookup/lookup-view-helpers.ts`.

### `notIn` is the other half of `in` (`-020`)

`notIn` works wherever `in` does: a view filter, the `filters` of a lookup, rollup or count (the same compiler), and a records-API `?filter` (`API-TABLES-RECORDS-LIST-066`). A record whose value is missing is not listed by either `in` or `notIn` — the SQL rule, the same on both engines. Pointers: `FILTER_OPERATOR_VOCABULARY` in `src/domain/models/app/tables/closed-vocabulary.ts`, `handleInOperator` in `src/infrastructure/database/table-queries/filter-operators.ts`.

### What "empty" means in a view filter (`-019`)

A view reads emptiness by the rule every surface shares: a value is empty when it is missing, NULL, empty text, an empty list (`[]`, which is also an empty multi-select) or an empty object (`{}`). Nothing else is empty: `0`, `false`, a blank space, `{"browser": null}` and `[null]` are values. The same compiler serves the `filters` of a lookup, rollup or count, so they follow the one rule too. Pointer: `handleNullOperator` in `src/infrastructure/database/table-queries/filter-operators.ts`, beside the parameterised `emptyValueCondition` it must match.

### Implementation References

- Spec file: [`specs/tables/views/view-filtering-conditions-and-groups.spec.ts`](../../../../specs/tables/views/view-filtering-conditions-and-groups.spec.ts)
- Schema: `src/domain/models/app/tables/views/index.ts`

---

## US-TABLES-VIEWS-FILTER-OPERATOR-VOCABULARY: Filter operator vocabulary

**As a** developer,
**I want to** have an unrecognised filter operator refused when my config is validated,
**so that** a filter I wrote as "greater than" cannot silently ship as "equals".

### Configuration

```yaml
tables:
  - id: 1
    name: orders
    fields:
      - { id: 1, name: reference, type: single-line-text }
      - { id: 2, name: amount, type: integer }
    views:
      - id: 1
        name: large_orders
        # `greaterThan`, not `gt` — see the vocabulary below. The short spelling is
        # the page/data-source vocabulary and is refused here.
        filters: { field: amount, operator: greaterThan, value: 100 }
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                | Status |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-TABLES-VIEWS-014                            | A view filter declaring an unrecognised operator is refused, and every supported one still decodes                       | ✅     |
| APP-TABLES-VIEWS-015                            | The same refusal covers the rollup, lookup and count filter blocks, not just table views                                 | ✅     |
| APP-TABLES-VIEWS-OPERATOR-VOCABULARY-REGRESSION | A config filter operator is a term from the vocabulary or it is refused by name, on every surface that shares the schema | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                | Spec file                                               |
| ------------------------------------------------------------ | ------------------------------------------------------- |
| APP-TABLES-VIEWS-014, -015 + -OPERATOR-VOCABULARY-REGRESSION | `specs/tables/views/filter-operator-vocabulary.spec.ts` |

> **The vocabulary is closed**: `equals` `notEquals` `greaterThan` `lessThan`
> `greaterThanOrEqual` `lessThanOrEqual` `contains` `startsWith` `endsWith`
> `isNull` `isNotNull` `isEmpty` `isNotEmpty` `isTrue` `isFalse` `in` `notIn`, case-sensitive. The
> short spellings of a page's data source (`eq`, `gt`…) are another vocabulary
> and are refused here.
>
> The refusal binds to `ViewFilterConditionSchema`, which four config surfaces
> share: table `views[].filters` and the `filters` block of the `rollup`,
> `lookup` and `count` field types. `APP-TABLES-VIEWS-015` pins the last three.
>
> The operators of the runtime filter builder (`isBefore`, `isAfter`, `isAnyOf`,
> `isNoneOf`, `between`) work on the loaded page and never reach a config
> filter, where they are refused like any unrecognised operator.

### Implementation References

- **Where the refusal lives**: `ViewFilterConditionSchema` in `src/domain/models/app/tables/views/filters.ts`, NOT the views index, so it reaches the `rollup`, `lookup` and `count` `filters` blocks, which import the same `ViewFiltersSchema`
- **Vocabulary source of truth**: `SQL_OPERATOR_MAP` plus the four handlers (`handlePatternOperator`, `handleNullOperator`, `handleBooleanOperator`, `handleInOperator`) in `src/infrastructure/database/table-queries/filter-operators.ts`.

---

## US-TABLES-VIEWS-READ-ONLY-GUARD: Read-only view guard

**As a** developer declaring `views[]` on a table,
**I want to** have the view exist and reject writes on whichever database engine I run,
**so that** a view is a dependable read-only window rather than a surface that
silently accepts writes — or an app that will not start.

### Overview

Left alone, both engines let writes through a simple view: PostgreSQL
auto-updates qualifying views, and SQLite honours whatever `INSTEAD OF` triggers
exist. The guard is what makes a declared view genuinely read-only rather than
incidentally so.

The guard is written for each engine, which is why the criterion below is
parameterised by dialect.

A NUMERIC view id never reaches the guard: no SQL view is created for one, by
design, because those are served by the records API through `?view=`.

### Acceptance Criteria

| Spec ID                               | Criterion                                                            | Status |
| ------------------------------------- | -------------------------------------------------------------------- | ------ |
| APP-TABLES-VIEWS-013                  | A declared view exists, filters, and refuses writes on either engine | ✅     |
| APP-TABLES-VIEWS-READ-ONLY-REGRESSION | An operator relies on a declared view as a read-only window          | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                | Spec file                                         |
| -------------------------------------------- | ------------------------------------------------- |
| APP-TABLES-VIEWS-013 + -READ-ONLY-REGRESSION | `specs/tables/views/read-only-view-guard.spec.ts` |

### Implementation References

- **Where the guard belongs**: `generateReadOnlyViewTrigger` in `src/infrastructure/database/views/view-generators.ts`, branching on `isSqliteRuntime()`. SQLite has no stored functions, so the rejection is a `SELECT RAISE(ABORT, …)` inside the trigger body rather than a `RAISE EXCEPTION` in a function the trigger references.
- **Statement shape**: deliberately the `DROP TRIGGER IF EXISTS` + `CREATE TRIGGER … INSTEAD OF … BEGIN … END` form already used by `src/infrastructure/database/lookup/lookup-view-triggers.ts` for view-backed tables — one SQLite trigger convention, not two.

---

## US-TABLES-VIEWS-FILTER-ROUND-TRIP: View filter round trip

**As a** developer building a client against the view API,
**I want to** be told the filter my config actually declares,
**so that** a filter UI I build from that endpoint shows the view as it really is, instead of offering to add a filter the view already has.

### Overview

`GET /api/tables/:tableId/views/:viewId` answers the filter as the config declares it, whatever its shape: a bare condition, `{ and: [...] }`, `{ or: [...] }`, or a group holding another group.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                        | Status |
| --------------------------------------------- | -------------------------------------------------------------------------------- | ------ |
| APP-TABLES-VIEWS-011                          | A bare-condition filter is reported as declared, and the grouped arms still are  | ✅     |
| APP-TABLES-VIEWS-012                          | A nested group is reported as declared rather than failing at the route boundary | ✅     |
| APP-TABLES-VIEWS-FILTER-ROUND-TRIP-REGRESSION | Every filter arm the config accepts is reported back unchanged                   | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                              | Spec file                                           |
| ---------------------------------------------------------- | --------------------------------------------------- |
| APP-TABLES-VIEWS-011, -012 + -FILTER-ROUND-TRIP-REGRESSION | `specs/tables/views/view-filter-round-trip.spec.ts` |

### Implementation References

- **Response schema**: `getViewResponseSchema` (`src/domain/models/api/tables/tables.ts`) models the union the config accepts — a bare condition, a group, and a group whose elements are themselves nodes — and draws its operator enum from `FILTER_OPERATOR_VOCABULARY.terms` (`src/domain/models/app/tables/closed-vocabulary.ts`).

---

## US-TABLES-VIEWS-006: View Fields and Grouping

**As a** developer,
**I want to** configure which fields a view exposes and how its records are grouped,
**so that** users can focus on the columns that matter to them and see records organized by category.

### Configuration

```yaml
tables:
  - id: 1
    name: employees
    fields:
      - id: 1
        name: name
        type: text
      - id: 2
        name: department
        type: single-select
      - id: 3
        name: salary
        type: currency
      - id: 4
        name: hire_date
        type: date
    views:
      - id: 1
        name: Public Directory
        fields: [name, department] # Only show name and department
      - id: 2
        name: HR View
        fields: [name, salary, department, hire_date]
      - id: 3
        name: By Status
        groupBy:
          field: status
      - id: 4
        name: By Assignee
        groupBy:
          field: assignee_id
          direction: asc # Alphabetical by group value
```

Both settings are compiled into the generated PostgreSQL VIEW, so the acceptance criteria below
assert against the database object rather than against an HTTP response. Reading a view over the
API is a separate concern — see [US-TABLES-VIEWS-API-ACCESS](#us-tables-views-api-access-view-api-access).

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                    | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-VIEW-FIELDS-001                 | A view with specific fields configured exposes only those configured fields                                                                                                                  | ✅     |
| APP-TABLES-VIEW-FIELDS-002                 | Fields are returned in specified order                                                                                                                                                       | ✅     |
| APP-TABLES-VIEW-FIELDS-003                 | A field left out of the view `fields` array is not exposed as a column                                                                                                                       | ✅     |
| APP-TABLES-VIEW-FIELDS-004                 | A `fields` array containing a non-existent field is rejected at boot                                                                                                                         | ✅     |
| APP-TABLES-VIEW-FIELDS-005                 | A view whose `fields` lists a `button` field is created on SQLite and PostgreSQL alike, without a column for the button, since a button stores nothing                                       | ✅     |
| APP-TABLES-VIEW-GROUP-BY-001               | Records are grouped by specified field                                                                                                                                                       | ✅     |
| APP-TABLES-VIEW-GROUP-BY-002               | A view grouped by a field with ascending direction orders records from lowest to highest                                                                                                     | ✅     |
| APP-TABLES-VIEW-GROUP-BY-003               | A view grouped by a field with descending direction orders records from highest to lowest                                                                                                    | ✅     |
| APP-TABLES-VIEW-GROUP-BY-004               | A `groupBy` referencing a non-existent field is rejected at boot                                                                                                                             | ✅     |
| APP-TABLES-VIEW-FIELDS-006                 | A filter, sort or total through a view naming a table field the view does not list is answered 404, exactly as one naming a field the reader may not read or a field the table does not have | ✅     |
| APP-TABLES-VIEW-FIELDS-GROUPING-REGRESSION | Developer configures view fields and grouping and the generated views honour both                                                                                                            | ✅     |

### Implementation References

- Spec file: [`specs/tables/views/view-fields-and-grouping.spec.ts`](../../../../specs/tables/views/view-fields-and-grouping.spec.ts)
- Schema: `src/domain/models/app/tables/views/index.ts`
- View generation: `src/infrastructure/database/views/view-generators.ts`

---

## US-TABLES-VIEWS-API-ACCESS: View API Access

**As a** developer,
**I want to** list a table's views, read a single view definition, and read records through a view over the REST API,
**so that** applications can apply a view's saved filters, sorts and field visibility without reconstructing its query parameters.

### Configuration

```yaml
tables:
  - id: 1
    name: employees
    fields:
      - id: 1
        name: name
        type: text
      - id: 2
        name: salary
        type: currency
    views:
      - id: 2
        name: HR View
        fields: [name, salary]
        permissions:
          read: ['admin'] # Only admins may list, read or query this view
```

### API Request

```
GET /api/tables/1/views
GET /api/tables/1/views/2
GET /api/tables/1/views/2/records
GET /api/tables/1/views/2/records?limit=20&offset=0
```

A view declaring `permissions: { public: true }` is also reachable without a session on the two single-view routes — its definition and its records — never on the catalogue. That contract, and why it is shaped this way, is `US-TABLES-VIEWS-PUBLIC` below; its HTTP rows sit in this table because they live in this story's spec file.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                        | Status |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-VIEWS-LIST-001             | Returns 200 with all views and their complete domain configurations                                                                                                                                              | ✅     |
| API-TABLES-VIEWS-LIST-002             | Returns 200 OK with empty array when no views                                                                                                                                                                    | ✅     |
| API-TABLES-VIEWS-LIST-003             | Returns 404 Not Found for non-existent table                                                                                                                                                                     | ✅     |
| API-TABLES-VIEWS-LIST-004             | Returns 401 when not authenticated                                                                                                                                                                               | ✅     |
| API-TABLES-VIEWS-LIST-005             | Only views the caller has read permission for are listed                                                                                                                                                         | ✅     |
| API-TABLES-VIEWS-LIST-006             | A view declaring `read: 'all'` or `'authenticated'` is listed for every signed-in role                                                                                                                           | ✅     |
| API-TABLES-VIEWS-LIST-007             | An admin sees a view whose read grant names only other roles                                                                                                                                                     | ✅     |
| API-TABLES-VIEWS-LIST-008             | An admin may list views on a table whose read grant names only other roles                                                                                                                                       | ✅     |
| API-TABLES-VIEWS-LIST-009             | `{ public: true }` lists for every role while a block declaring no `read` stays denied                                                                                                                           | ✅     |
| API-TABLES-VIEWS-LIST-010             | Returns 401 to an anonymous caller even when view and table both declare `read: 'all'`                                                                                                                           | ✅     |
| API-TABLES-VIEWS-GET-001              | Returns the view with its basic `id` and `name` properties                                                                                                                                                       | ✅     |
| API-TABLES-VIEWS-GET-002              | Returns the view with its `filters` configuration                                                                                                                                                                | ✅     |
| API-TABLES-VIEWS-GET-003              | Returns the view with its `sorts` configuration                                                                                                                                                                  | ✅     |
| API-TABLES-VIEWS-GET-004              | Returns the view with its `fields` array and `groupBy` configuration                                                                                                                                             | ✅     |
| API-TABLES-VIEWS-GET-005              | Returns the view with its `isDefault` flag                                                                                                                                                                       | ✅     |
| API-TABLES-VIEWS-GET-006              | Returns 404 when the view does not exist                                                                                                                                                                         | ✅     |
| API-TABLES-VIEWS-GET-007              | Returns 404 when the table does not exist                                                                                                                                                                        | ✅     |
| API-TABLES-VIEWS-GET-008              | Returns 401 when not authenticated                                                                                                                                                                               | ✅     |
| API-TABLES-VIEWS-GET-009              | Returns 404 when the caller lacks the view read permission (S1 anti-enumeration)                                                                                                                                 | ✅     |
| API-TABLES-VIEW-RECORDS-001           | Returns records with view filter applied                                                                                                                                                                         | ✅     |
| API-TABLES-VIEW-RECORDS-002           | Returns records with view sort applied                                                                                                                                                                           | ✅     |
| API-TABLES-VIEW-RECORDS-003           | Returns only fields specified in view visibility config                                                                                                                                                          | ✅     |
| API-TABLES-VIEW-RECORDS-004           | Applies the view's combined filters, sorts, and fields to the returned records                                                                                                                                   | ✅     |
| API-TABLES-VIEW-RECORDS-005           | Returns 404 when user lacks view read permission (S1 anti-enumeration)                                                                                                                                           | ✅     |
| API-TABLES-VIEW-RECORDS-006           | Returns 404 Not Found for non-existent view                                                                                                                                                                      | ✅     |
| API-TABLES-VIEW-RECORDS-007           | Returns 401 when not authenticated                                                                                                                                                                               | ✅     |
| API-TABLES-VIEW-RECORDS-008           | View records honour the literal rungs and the admin override                                                                                                                                                     | ✅     |
| API-TABLES-VIEWS-GET-010              | An anonymous caller reads the definition of a public view                                                                                                                                                        | ✅     |
| API-TABLES-VIEWS-GET-011              | An anonymous caller gets the same 401 for a non-public view as for an unknown one                                                                                                                                | ✅     |
| API-TABLES-VIEW-RECORDS-009           | An anonymous caller lists a public view and receives only its fields                                                                                                                                             | ✅     |
| API-TABLES-VIEW-RECORDS-010           | A public view drops a requested field outside its fields list                                                                                                                                                    | ✅     |
| API-TABLES-VIEW-RECORDS-011           | A caller filter narrows the rows of a public view but cannot un-apply the filter of the view                                                                                                                     | ✅     |
| API-TABLES-VIEW-RECORDS-012           | A public view ignores a request for deleted records                                                                                                                                                              | ✅     |
| API-TABLES-VIEW-RECORDS-013           | A public view pages its rows and reports the total                                                                                                                                                               | ✅     |
| API-TABLES-VIEW-RECORDS-014           | Writes stay 401 for the anonymous caller a public view admits                                                                                                                                                    | ✅     |
| API-TABLES-VIEW-RECORDS-015           | A view sorted by a single-select orders its rows by the declared options, whatever characters an option holds (an apostrophe, a `--`, a backslash), on both engines                                              | ✅     |
| API-TABLES-VIEWS-LIST-011             | An anonymous caller is refused the view catalogue even when a public view exists                                                                                                                                 | ✅     |
| API-TABLES-VIEWS-GET-012              | A view with no permissions block is refused to a signed-in role the table itself refuses                                                                                                                         | ✅     |
| API-TABLES-VIEW-RECORDS-016           | A view with no permissions block answers a member the table refuses with the same 404 as a missing view, on its definition and its rows                                                                          | ✅     |
| API-TABLES-VIEW-RECORDS-017           | A view whose own read grant names a role the table refuses still serves that role, and a public view still serves a visitor                                                                                      | ✅     |
| APP-TABLES-VIEWS-ACCESS-REGRESSION-6  | A member reads the payroll view granted to her and a visitor reads the public roster, on a table neither may read                                                                                                | ✅     |
| API-TABLES-VIEW-RECORDS-018           | A view granted to every signed-in role serves a role its table refuses                                                                                                                                           | ✅     |
| API-TABLES-VIEW-RECORDS-019           | A view opened by its own grant still withholds a field the reader may not read                                                                                                                                   | ✅     |
| API-TABLES-VIEW-RECORDS-020           | A view opened by its own grant still hides the rows the row-level rule excludes                                                                                                                                  | ✅     |
| APP-TABLES-VIEWS-ACCESS-REGRESSION-7  | A view opened by its own grant serves the roles it names, minus hidden fields and hidden rows                                                                                                                    | ✅     |
| APP-TABLES-VIEWS-ACCESS-REGRESSION    | Developer reads views, view definitions and view records through the API                                                                                                                                         | ✅     |
| APP-TABLES-VIEWS-ACCESS-REGRESSION-4  | A team lead sorts tasks by a priority list whose labels hold quotes and dashes, on either engine                                                                                                                 | ✅     |
| API-TABLES-VIEWS-LIST-012             | The view list gives each view with only the fields, filter conditions and sorts its reader may read, and still lists a view whose filter and sort rest only on fields hidden from them                           | ✅     |
| API-TABLES-VIEWS-GET-013              | A single view definition gives only the fields, filter conditions and sorts its reader may read, never the name of a hidden field or a value filtered on it                                                      | ✅     |
| API-TABLES-VIEW-RECORDS-021           | A member of a group a view grant names lists the view, reads its definition and reads its records, while a member of another group does not                                                                      | ✅     |
| API-TABLES-VIEW-RECORDS-026           | A list read through a view sorts by a single-select whose options are written with a label, by the view's own sort or the reader's, in the options' declared order, a record with no value last, on both engines | ✅     |
| API-TABLES-VIEWS-LIST-013             | The view list of a table admits exactly the callers its records admit and refuses the others with the 404 of a table that does not exist                                                                         | ✅     |
| API-TABLES-VIEWS-LIST-014             | A view definition and its table name a looked-up field, with its condition and its sort, only to a reader who may read the linked field, as the records of the view do (SQLite and PostgreSQL)                   | ✅     |
| APP-TABLES-VIEWS-ACCESS-REGRESSION-8  | A finance member opens the finance review a group grant opens to her, and a marketer does not                                                                                                                    | ✅     |
| APP-TABLES-VIEWS-ACCESS-REGRESSION-9  | A member gets nothing of the payroll register through a view that declares no grant                                                                                                                              | ✅     |
| APP-TABLES-VIEWS-ACCESS-REGRESSION-10 | A viewer the campaign table refuses is refused its ungranted view and still reads the public one                                                                                                                 | ✅     |
| APP-TABLES-VIEWS-ACCESS-REGRESSION-11 | A member lists the views of exactly the project-office tables whose records she reads                                                                                                                            | ✅     |
| APP-TABLES-VIEWS-ACCESS-REGRESSION-5  | A member opens the claims views and reads no field kept from him, in the list or in a single view                                                                                                                | ✅     |

### A single-select sort is bound, not spliced (`-015`)

A view sorted by a single-select lists its rows in the options' declared order, through a `CASE` built from the option values (`buildSingleSelectCaseExpression`, `src/infrastructure/database/table-queries/query-helpers/aggregation-helpers.ts`), each bound as a parameter like every other runtime value (DEC-247 point 9). The records list itself sorts a single-select by value, not by option order (`sortByOptionOrder` is the view route's switch), so the view route is where the `CASE` runs.

### A sort by options written with a label (`-026`)

An option is a text or `{ value, label, color }`. The value is what the column stores and what the sort compares; the label never enters the statement. A CSV or XLSX export sorted by such a field goes through the same statement.

### The view permission ladder

`RoleBasedViewPermissionsSchema.read` is typed `TablePermissionSchema`, the same three-rung ladder
every other surface uses.
config, still open and worth a decision.

All three view gates run the canonical evaluator (`evaluatePermission`,
`src/domain/models/app/auth/permission-evaluation.ts`): the VIEW grant under
`DENY_WHEN_UNDECLARED` (a `permissions` block declaring no `read` stays denied) under
`adminOverride: 'admin-outranks-role-list'`; the TABLE gate is the records route's own gate, so the
view list and a view with no block answer exactly as the table's records do (see below).

`-LIST-009` and `-LIST-010` pin two boundaries: the `{ public: true }`
union member, which the evaluator knows nothing about and which is therefore still answered
before the ladder is consulted; and the DEC-059 anonymous carve-out, which is scoped by path
shape to the record read routes and does not reach `/views*`.

`US-TABLES-VIEWS-PUBLIC` widens that carve-out by exactly one literal: `{ public: true }` opens `GET /views/:v` and `GET /views/:v/records` to an anonymous caller, and nothing else does — not `read: 'all'`, not a view with no permissions block, not the catalogue. `-LIST-010` holds for every other shape (`-GET-011`, `-LIST-011`).

### A view with no permissions block inherits the table's read

**Ruling: a view with no `permissions` block inherits the table's `read`.** It answers exactly the
callers the table's records answer — the records route's own gate, with `inherit` / `override`,
groups and the admin override resolved — and anyone else gets the same 404 as for a view that does
not exist. The inheritance applies to the definition, the records and the catalogue alike
(`API-TABLES-VIEWS-GET-012`, `API-TABLES-VIEW-RECORDS-016`: a member on a table only an admin may
read gets nothing of it through such a view).

A block that is present keeps its meaning and is checked **instead of** the table's read, not after
it: `'all'`, `'authenticated'`, a role list or `group:` entries, and `{ public: true }`, which is the
one shape meant to open a view past the session (`US-TABLES-VIEWS-PUBLIC`). A view that declares a
grant opening a table to roles the table refuses is intended, not a gap (`-017`, `-018`); what such a
view serves still passes the reader's field grants and the table's row-level rule (`-019`, `-020`).
A block that declares no `read` stays denied (`-LIST-009`).

The catalogue `GET /views` follows the same gate: it answers exactly the callers the table's records
answer — every role, the viewer included — refuses the others with the 404 of a table that does not
exist, and names only the views the caller may open (`API-TABLES-VIEWS-LIST-013`). A specification
that drives a viewer through a view therefore gives the table a `read` that admits the viewer.

### Grouping through a view

A view's `groupBy` is compiled into the generated database view, but neither API endpoint applies
it: `GET /views/:v/records` accepts no `groupBy` or `aggregate` and answers rows only, and
`?view=` on the records list ignores the view's grouping. So a page grid bound to a view with
`dataSource.view` gets **no groups** — a grid-level `groupBy` or `aggregate` on a view-bound grid
has nothing to read them from. Grouped figures are reached through the records list with
`?view=` and an explicit `groupBy`.

### Implementation References

- Spec file: [`specs/tables/views/view-api-access.spec.ts`](../../../../specs/tables/views/view-api-access.spec.ts)
- Schema: `src/domain/models/app/tables/views/index.ts`
- API Routes: `GET /api/tables/:tableId/views`, `GET /api/tables/:tableId/views/:viewId`, `GET /api/tables/:tableId/views/:viewId/records`

---

---

## US-TABLES-VIEWS-MATERIALIZED-DIALECT-GUARD: Materialized View Dialect Guard

**As a** developer,
**I want to** declare a view `materialized: true` whichever database my app runs on,
**so that** the same configuration starts on SQLite, which has no materialized views, and on PostgreSQL, which has them.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                           | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-VIEWS-016                     | A table declaring `materialized: true` starts and serves its view on BOTH engines: SQLite degrades to a plain view rather than aborting schema init | ✅     |
| APP-TABLES-VIEWS-MATERIALIZED-REGRESSION | An operator declares a materialized view and the app serves it on the engine they actually run (regression, dual-dialect)                           | ✅     |

### Implementation References

- Spec file: [`specs/tables/views/materialized-view-dialect-guard.spec.ts`](../../../../specs/tables/views/materialized-view-dialect-guard.spec.ts)
- View generation: `src/infrastructure/database/views/view-generators.ts`

---

## US-TABLES-VIEWS-PUBLIC: Public View Config

**As a** developer whose table must stay private while a slice of it is published,
**I want to** mark one view `public` and have visitors with no account read exactly that view — its rows, its columns, nothing else,
**so that** people who will never sign in (campaign owners, applicants, partners) can follow a live list at a stable address without the whole table becoming `read: 'all'`.

### Overview

A campaign register is kept by a small team and read by about sixty owners who hold no account. `permissions.read: 'all'` on the TABLE (DEC-059) would serve every column and every row to anyone — the owners' emails, the disabled campaigns, the internal budget. What they need is narrower: one saved projection, published.

Views carry the projection — `fields`, `filters`, `sorts` — and `permissions: { public: true }` publishes it.

### The contract

Each clause is what an implementation is measured against:

1. **Only the `public` literal opens a view past the session.** `read: 'all'` on a view keeps meaning "every SIGNED-IN role", and a view with no `permissions` block means whoever the table's `read` admits. A visitor asking for either gets the same 401, with the same body, as for a view that was never declared — existence must not change the answer (anti-enumeration, the precedent of `-LIST-010`/`-GET-008`/`-VIEW-RECORDS-007`).
2. **Two routes, reads only.** `GET /api/tables/:t/views/:v` and `GET /api/tables/:t/views/:v/records`. The catalogue `GET /views` stays 401 for a visitor even when a public view exists: listing would name every view, private ones included, with the filters each was drawn around. Writes to the table stay 401 for the same caller — a public view is a read grant on one projection; writes stay on the table's own permissions.
3. **`fields` is a hard, server-side whitelist, and it is required.** A public view must declare a non-empty `fields`; a public view without one is refused when the config loads, naming the view. The columns served are `fields` ∩ what the reader's role may read — a field grant naming admins only still removes that column for a visitor. A caller `?fields=` is intersected with the list (narrowing only, never widening). The groups and the definition are made of the same fields: a view that groups by a field it does not list is served ungrouped to a reader it alone lets in, a signed-in one included, and its definition names no other field in `groupBy`, `sorts` or `filters`. Someone who reads the table gets the grouping (DEC-2197).
4. **The view's `filters` and `sorts` apply on the server.** A caller `?filter=` is AND-merged with the view's — it narrows, it cannot un-apply. `page`, `limit`, `sort` and `q` are accepted, and the response carries the `pagination` envelope with a `total` counted over the view's rows. `?deleted=` and `includeDeleted` are ignored: the trash is a privilege of the records route, not a query parameter a visitor can add.
5. **A public view on a table with `rowLevelPermissions` reads its rows through the rule, for a visitor as for anyone.** The view-records read applies the table's row rule before the view's own `filters`, so a rule that names no `$currentUser` — `status = published` — keeps for a visitor exactly the rows it keeps for everyone, and a rule that names `$currentUser` keeps none for her, since she has no identity to match. A row the rule hides is absent: neither its values, nor its count in a group, nor its existence reaches the visitor. (DEC-1060)
6. **Relationship labels follow the guest rule.** A relationship column on a public view shows its related record's label only when the related table is `read: 'all'`; otherwise the stored key stays, exactly as for any reader who may not read the related field.

### A view's grant and the table's

`{ public: true }` is the one shape meant to open a view past the table, bounded by the clauses above.

### Configuration

```yaml
tables:
  - id: 1
    name: campaigns
    permissions:
      read: [admin, member] # the table stays private
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [planned, running, closed] }
      - { id: 3, name: deadline, type: date }
      - { id: 4, name: owner_email, type: email }
      - { id: 5, name: disabled, type: checkbox }
    views:
      - id: open_campaigns
        name: Open campaigns
        fields: [name, status, deadline] # the only columns a visitor is served
        filters:
          and:
            - { field: disabled, operator: isFalse, value: false }
        sorts:
          - { field: deadline, direction: asc }
        permissions:
          public: true
```

A page shows it to visitors through `dataSource.view` — see `US-PAGES-DATA-COMPONENTS-DATA-TABLE-VIEW-BINDING`.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-VIEWS-017               | A public view that declares no fields is refused, naming the view                                                                                                                                                                        | ✅     |
| APP-TABLES-VIEWS-018               | A public view on a table with row-level read rules is accepted, whether or not its rule names the current user, since the view reads its rows through that rule                                                                          | ✅     |
| API-TABLES-VIEW-RECORDS-022        | On a table whose row rule keeps running campaigns, an anonymous caller lists the public view and receives only the running rows the view keeps, with only its fields                                                                     | ✅     |
| API-TABLES-VIEW-RECORDS-023        | On a table whose row rule names the current user, an anonymous caller lists the public view and receives no row, while a signed-in owner receives her own                                                                                | ✅     |
| API-TABLES-VIEW-RECORDS-027        | A view served to a reader it alone lets in is grouped only by fields it lists, and its rows, its groups and its definition carry no other field; someone who reads the table gets the grouping, as an admin does                         | ✅     |
| API-TABLES-VIEW-RECORDS-028        | A grid, a list and a gallery on a public view grouped by a field it does not list show a visitor its rows under no heading, in an app with accounts or with none, and a grid and a gallery show someone who reads the table the headings | ✅     |
| APP-TABLES-VIEWS-031               | A view written as a query that declares permissions, a role list or public, is refused, naming the view and saying what to write instead                                                                                                 | ✅     |
| APP-TABLES-VIEWS-032               | A view written as a query that declares a feed is refused, naming the view and saying what to write instead                                                                                                                              | ✅     |
| APP-TABLES-VIEWS-PUBLIC-REGRESSION | An author declares a public view and the config refuses the shape it cannot keep                                                                                                                                                         | ✅     |

The HTTP half of the ruling — clauses 1, 2, 3, 4 — is pinned in `US-TABLES-VIEWS-API-ACCESS`, whose spec file owns the view routes: `API-TABLES-VIEWS-GET-010`, `-GET-011`, `API-TABLES-VIEW-RECORDS-009` … `-014`, `API-TABLES-VIEWS-LIST-011`, and `APP-TABLES-VIEWS-ACCESS-REGRESSION-3`. Clause 5 is pinned on the records route by `API-TABLES-VIEW-RECORDS-022` and `-023`, and on a page by `APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-028` (a grouped visitor gallery). Clause 6 is pinned on a page by `APP-PAGES-DATATABLE-VIEWBIND-005`.

### E2E spec ID → file mapping

| Spec ID range                                                                                                           | Spec file                                       |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| APP-TABLES-VIEWS-017 .. -018, API-TABLES-VIEW-RECORDS-022 .. -023, -027 .. -028 + -PUBLIC-REGRESSION                    | `specs/tables/views/public-view-config.spec.ts` |
| API-TABLES-VIEWS-GET-010 .. -011, API-TABLES-VIEW-RECORDS-009 .. -014, API-TABLES-VIEWS-LIST-011 + -ACCESS-REGRESSION-3 | `specs/tables/views/view-api-access.spec.ts`    |

### Implementation References

- **Schema**: `src/domain/models/app/tables/views/permissions.ts` — `PublicViewPermissionsSchema` (annotation already states the contract). The two config refusals belong in `src/domain/models/app/tables/table-views-validation.ts`, beside the existing view field/filter/sort checks.
- **Middleware**: `src/presentation/api/middleware/auth.ts` — the path shapes of `/views/:v` and `/views/:v/records`, GET only, admitted when the named view (matched by id or name) is `{ public: true }`
- **Program**: `getViewRecordsProgram` (`src/application/use-cases/tables/table-operations.ts`) delegates to the records list program with `filter = AND(view.filters, caller)`, `sort = caller ?? view.sorts`, `fields = view.fields ∩ caller`, `includeDeleted: false` and the request's pagination, answering the `{ records, pagination }` envelope with the guest label rule
- **Routes**: `src/presentation/api/tables/view-routes.ts` parses the query for the records route.
- **Not touched**: `user_saved_views`, `/api/shared-views/*` and the shared-view page guard are a different feature.

---

## US-TABLES-VIEWS-QUERY-SERVING: Query View Serving

**As a** developer who writes a view as a SQL `query` for reporting,
**I want to** keep that view in the database for my own SQL clients while no records road serves it,
**so that** a query I wrote never reaches a reader with rows or fields the table's own rules would keep from her.

**Status**: `[x]` Complete — no records road serves a view written as a query, and every key that would serve one is refused (DEC-1545).

### Ruling

A view has two modes: described by `filters`, `sorts` and `fields`, or written as a `query` (with or without `materialized`). A query may join, aggregate and read any table, and its output cannot carry a table's row rule or field grants. So (DEC-1545):

1. **No road serves a view written as a query.** Its records route, its definition, the table's view list, `?view=` on the records list, the email export, a feed and a page component answer it exactly as a view the table does not declare, before any read. The database still holds the view, on SQLite as a plain view.
2. **It takes no grant and is published nowhere.** `permissions` (a role list or `public: true`) and `feed` on a view with `query`, and a page component bound to one, are refused when the config loads, each naming the view and saying to describe it with fields, filters and sorts instead (`APP-TABLES-VIEWS-031`, `-032` in `US-TABLES-VIEWS-PUBLIC`; `APP-PAGES-DATA-BINDING-VIEW-OR-TABLE-034`).
3. **Later, only a reader no rule restricts.** A later slice may serve a query view's own output, through its records route only, to a caller who reads every row and every field of every table the app declares; never under a grant of the view's own and never to a visitor.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                         | Status |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-TABLES-VIEW-RECORDS-024               | A view written as a query answers its records route, its definition and the view list as a view the table does not declare, for an admin, a member and a visitor, on both engines | ✅     |
| API-TABLES-VIEW-RECORDS-025               | The records list asked for a view written as a query answers as for a view the table does not declare, on both engines                                                            | ✅     |
| APP-TABLES-VIEWS-033                      | A materialized view written as a query takes no permissions and is not served as records, while the database still holds it                                                       | ✅     |
| APP-TABLES-VIEWS-QUERY-SERVING-REGRESSION | An operator keeps a view written as a query for her own SQL clients and no records road serves it                                                                                 | ✅     |

### Implementation References

- Spec file: [`specs/tables/views/query-view-serving.spec.ts`](../../../../specs/tables/views/query-view-serving.spec.ts)
- Schema: `src/domain/models/app/tables/views/view.ts`, `src/domain/models/app/tables/views/permissions.ts`
- API Routes: `GET /api/tables/:tableId/views`, `GET /api/tables/:tableId/views/:viewId`, `GET /api/tables/:tableId/views/:viewId/records`, `GET /api/tables/:tableId/records?view=`

---

## US-TABLES-VIEWS-COLOR-RULES: View Color Rules

**As a** developer whose team reads a shared view of deals or tasks,
**I want to** colour a view's rows, or one of their cells, when a condition holds (a deal above 10,000 in green, a late task in red),
**so that** the records that need attention stand out wherever the view is shown, and a colour never tells a reader a value she may not read.

### Behavior

`views[].colors` is an ordered list of up to 20 rules `{ when, color, target? }`. `when` is a condition in the view filters' grammar; `color` is a `#rrggbb` fill; `target` is `row`, the default, or a field name to colour that one cell. For the row, the first row rule that holds wins; for each cell, the first rule targeting that field that holds. The server resolves the colours of every record it returns through the view: the view's records carry them as `_colors: { row?, cells? }`, and a data table bound to the view fills the row or the cell, the text colour derived to stay legible. A record no rule matches keeps what the grid draws without one.

A rule whose condition names a field the reader may not read, or reads masked, is skipped for her, and so is a rule colouring such a field. A visitor of a public view reads the view's fields only, so a rule on any other field colours nothing for her.

The config is refused when it is read: a view written as a query cannot carry colours; a rule may not read a field the table does not declare; a rule may not colour a field the view does not show.

### Configuration

```yaml
tables:
  - id: 1
    name: deals
    fields:
      - { id: 1, name: company, type: single-line-text }
      - { id: 2, name: amount, type: integer }
      - { id: 3, name: stage, type: single-select, options: [lead, won, lost] }
    views:
      - id: pipeline
        name: Pipeline
        fields: [company, amount, stage]
        colors:
          - when: { field: stage, operator: equals, value: lost }
            color: '#fecaca'
          - when: { field: amount, operator: greaterThan, value: 10000 }
            color: '#bbf7d0'
          - when: { field: stage, operator: equals, value: won }
            color: '#16a34a'
            target: stage
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                           | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-VIEW-COLOURS-001        | The view's records carry the colour of the first row rule that holds, and a record no rule matches carries none                                     | ✅     |
| APP-TABLES-VIEW-COLOURS-002        | A rule targeting a field colours that one cell of the records it matches, beside the row's own colour                                               | ✅     |
| APP-TABLES-VIEW-COLOURS-003        | A rule reading a field the reader may not read colours nothing for her, while an admin who may read it receives the colour                          | ✅     |
| APP-TABLES-VIEW-COLOURS-004        | A data table bound to the view fills the matching rows with their colour and draws their text in a legible colour                                   | ✅     |
| APP-TABLES-VIEW-COLOURS-005        | A view written as a query, a rule reading an undeclared field and a rule colouring a field the view does not show are each refused, naming the view | ✅     |
| APP-TABLES-VIEW-COLOURS-006        | A visitor of a public view receives the colours of the rules reading the view's fields, and none of a rule reading a field the view leaves out      | ✅     |
| APP-TABLES-VIEW-COLOURS-REGRESSION | A team colours its pipeline view by conditions, and a reader never receives a colour drawn from a value she cannot read                             | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                     | Spec file                                     |
| ------------------------------------------------- | --------------------------------------------- |
| APP-TABLES-VIEW-COLOURS-001 .. -006 + -REGRESSION | `specs/tables/views/view-color-rules.spec.ts` |

### Implementation References

- **Decision**: `docs/user-stories/decisions.md` DEC-1514
- **Schema**: `src/domain/models/app/tables/views/colors.ts` (`ViewColorsSchema`); the three refusals belong in `src/domain/models/app/tables/table-views-validation.ts`
- **Wire**: `src/domain/models/api/tables/colors.ts` (`recordColorsSchema`, carried as `_colors` by `recordSchema`)
- **Evaluation**: `src/domain/models/app/tables/condition-match-service.ts`, the evaluator the row rules use, on the fields the reader may read unmasked
- **Drawing**: the data table's `rowColorField` fill and its derived text colour (`specs/pages/data-components/data-table/option-colors.spec.ts`)

---

## US-TABLES-VIEWS-COLOR-SCALES: Color Scales and Hand Colors

**As a** developer whose users read figures in a grid the way they read a spreadsheet,
**I want to** fill a number column with a colour scale, and let people colour a cell or a range by hand,
**so that** the highest and lowest values show at a glance and a team can mark cells without a new field.

### Behavior

A view's `colors` also takes scales: `{ target: <field>, scale: { min, mid?, max, from?, to? } }`. Each cell of the number field is filled by where its value sits between `from` and `to`, by default the lowest and the highest value among every row the view returns to the reader, row rules applied. The colour of each channel is interpolated and rounded half up; a value outside the ends takes the nearer end's colour, and an empty value is not filled. A scale on a field the reader may not read is not drawn for her, and its ends are never computed over it.

`tables[].cellColors: true` keeps a colour per cell, set by hand. A writer sends `cellColors: { <field>: "#rrggbb" | null }` with an update, or with each entry of a batch update to colour a range, stored together or not at all. She colours the fields she may write, and a refused colour (a field she may not write, a field a record-state lock freezes, a record or a table she may not update) is answered exactly as a write of that field's value would be, whether or not the table keeps colours. A colour-only change does not move `updatedAt`, and the answer to a write carrying colours is the record with its colours as stored. One record's colours hold at most 64 KiB, and a table whose primary key spans several fields cannot keep colours. Every record read carries `_cellColors`, holding the fields the reader may read. On a view, a cell takes a matching rule first, then a scale, then its hand colour.

A writer also colours a cell's text by hand (DEC-1526): `cellTextColors: { <field>: "#rrggbb" | null }` beside `cellColors`, on an update or each entry of a batch update, judged exactly as a fill is, with the same answers when refused; `null` clears the text colour and keeps the fill. Every record read carries `_cellTextColors`, holding the fields the reader may read, and a data table draws the cell's text in that colour over whatever fills it. Text colours share the record's colour column and its 64 KiB bound, and, like fills, move no update time, write no history, start no automation and are not copied or exported.

### Configuration

```yaml
tables:
  - id: 1
    name: budgets
    cellColors: true
    fields:
      - { id: 1, name: line, type: single-line-text }
      - { id: 2, name: spent, type: integer }
    views:
      - id: overview
        name: Overview
        fields: [line, spent]
        colors:
          - target: spent
            scale: { min: '#ffffff', max: '#ff0000' }
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                      | Status |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TABLES-VIEW-COLOURS-007          | A scale fills each cell of its field by where the value sits between the lowest and the highest value the view returns, and leaves an empty value unfilled                                     | ✅     |
| APP-TABLES-VIEW-COLOURS-008          | A scale with set ends and a middle colour interpolates through the middle, and a value outside the ends takes the nearer end's colour                                                          | ✅     |
| APP-TABLES-VIEW-COLOURS-009          | A scale's ends are taken over the rows the reader may read, and a scale on a field she may not read fills nothing for her                                                                      | ✅     |
| APP-TABLES-VIEW-COLOURS-010          | A scale on a field that is not a number and a scale whose start is not lower than its end are each refused, naming the view                                                                    | ✅     |
| APP-TABLES-VIEW-COLOURS-011          | A writer colours a cell by hand and every reader of the record receives the colour, a null clears it, and the change does not move the record's update time                                    | ✅     |
| APP-TABLES-VIEW-COLOURS-012          | A batch update colours a range of records together, and an entry the writer may not update leaves none of the range coloured                                                                   | ✅     |
| APP-TABLES-VIEW-COLOURS-013          | A writer cannot colour a field she may not write, and a reader who may not read a field receives no colour for it                                                                              | ✅     |
| APP-TABLES-VIEW-COLOURS-014          | A table that keeps no cell colours refuses a colour with its own message and stores nothing                                                                                                    | ✅     |
| APP-TABLES-VIEW-COLOURS-015          | On a view, a cell takes a matching rule's colour before its scale's, and its scale's before its hand colour                                                                                    | ✅     |
| APP-TABLES-VIEW-COLOURS-016          | A data table fills a cell coloured by hand with that colour                                                                                                                                    | ✅     |
| APP-TABLES-VIEW-COLOURS-017          | A colour on a record of a table the writer may not update answers exactly what a write of a field there answers, whether or not the table keeps cell colours, and stores nothing               | ✅     |
| APP-TABLES-VIEW-COLOURS-018          | A colour on a field a record-state lock freezes is refused as a write of that field is, and a field the lock leaves free can still be coloured                                                 | ✅     |
| APP-TABLES-VIEW-COLOURS-019          | The answer to a write carrying colours is the record with its colours as stored after the write                                                                                                | ✅     |
| APP-TABLES-VIEW-COLOURS-020          | A table whose records are identified by several fields cannot keep cell colours, and the configuration is refused naming the table                                                             | ✅     |
| APP-TABLES-VIEW-COLOURS-021          | A writer colours a cell's text by hand beside its fill and every reader receives it, and a null clears the text colour and keeps the fill                                                      | ✅     |
| APP-TABLES-VIEW-COLOURS-022          | A text colour is refused as a write of its field is, a reader receives none for a field she may not read, and a table without colours refuses it                                               | ✅     |
| APP-TABLES-VIEW-COLOURS-023          | A batch update colours the text of a range together, and an entry the writer may not update leaves none of the range coloured                                                                  | ✅     |
| APP-TABLES-VIEW-COLOURS-024          | A data table draws a cell's text in its hand colour over its fill, and a cell with a fill alone keeps legible text                                                                             | ✅     |
| APP-TABLES-VIEW-COLOURS-025          | A hand text colour is drawn over a hand fill or no fill, and a cell a view's rule or scale fills keeps that fill's legible text                                                                | ✅     |
| APP-TABLES-VIEW-COLOURS-026          | A colour-only write answers a receipt naming each coloured record the writer may read, at a higher generation than the table's last write, and a refused colour answers none                   | ✅     |
| APP-TABLES-VIEW-COLOURS-027          | A page open on the table is told to read it again by one notice carrying no colour, row or field when a colour is set on a line its reader reads, and nothing when the line is hidden from her | ✅     |
| APP-TABLES-VIEW-COLOURS-REGRESSION-2 | A team spreads a scale over its budget lines and colours a range by hand, and each reader receives only the colours of the fields she may read                                                 | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                       | Spec file                                                 |
| --------------------------------------------------- | --------------------------------------------------------- |
| APP-TABLES-VIEW-COLOURS-007 .. -027 + -REGRESSION-2 | `specs/tables/views/color-scales-and-hand-colors.spec.ts` |

### Implementation References

- **Decision**: `docs/user-stories/decisions.md` DEC-1515; text colours DEC-1526; receipt and realtime notice DEC-1677
- **Schema**: `src/domain/models/app/tables/views/colors.ts` (`ViewColorScaleSchema`), `src/domain/models/app/tables/cell-colors.ts` (`TableCellColorsSchema`)
- **Wire**: `src/domain/models/api/tables/colors.ts` (`cellColorsSchema` read as `_cellColors`, `cellColorsWriteSchema` on `updateRecordRequestSchema` and each `batchUpdateRecordsRequestSchema` entry; `cellTextColorsSchema` read as `_cellTextColors`, `cellTextColorsWriteSchema` beside it)
- **Column**: `_cell_colors`, added through the table migration path that adds a field's column, on both dialects

---

## Coverage Summary

| User Story                                 | Title                                | Spec Count | Status   |
| ------------------------------------------ | ------------------------------------ | ---------- | -------- |
| US-TABLES-VIEWS-001                        | View Definition Schema and Sorting   | 16         | Complete |
| US-TABLES-VIEWS-FILTERING                  | View Filtering Conditions and Groups | 16         | Complete |
| US-TABLES-VIEWS-FILTER-OPERATOR-VOCABULARY | Filter operator vocabulary           | 3          | Complete |
| US-TABLES-VIEWS-READ-ONLY-GUARD            | Read-only view guard                 | 2          | Complete |
| US-TABLES-VIEWS-FILTER-ROUND-TRIP          | View filter round trip               | 3          | Complete |
| US-TABLES-VIEWS-006                        | View Fields and Grouping             | 9          | Complete |
| US-TABLES-VIEWS-API-ACCESS                 | View API Access                      | 38         | Partial  |
| US-TABLES-VIEWS-MATERIALIZED-DIALECT-GUARD | Materialized View Dialect Guard      | 2          | Complete |
| US-TABLES-VIEWS-PUBLIC                     | Public View Config                   | 2          | Complete |
| **Total**                                  |                                      | **91**     |          |
