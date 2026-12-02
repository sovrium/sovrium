# Record Actions

> Reading and writing table records from a workflow: single-row CRUD, filtered reads, and the batch operators.

A `record` step reads and writes the app's tables, under the same access rules and validation as the records API.

```yaml
- name: logActivity
  type: record
  operator: create
  props:
    table: activity_log
    data:
      action: 'order.created'
      order_id: '{{trigger.data.id}}'
      occurred_at: '{{now}}'
```

| Operator      | Props                                                       | Does                                                                      |
| ------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| `create`      | `table`, `data`                                             | Inserts one record                                                        |
| `read`        | `table`, `id`                                               | Reads one record by primary key                                           |
| `list`        | `table`, `filter?`, `fields?`, `sort?`, `limit?`, `offset?` | Reads a filtered, ordered, paged set                                      |
| `aggregate`   | `table`, `filter?`, `aggregations`, `groupBy?`              | Computes counts, sums, averages, extremes and percentiles in the database |
| `update`      | `table`, `data`, `id` or `filter`                           | Updates the record with that id, or the records matching the filter       |
| `delete`      | `table`, `filter`                                           | Soft-deletes the records matching the filter                              |
| `upsert`      | `table`, `data`, `id` or `filter`                           | Updates if a match exists, otherwise creates                              |
| `batchCreate` | `table`, `items`, `continueOnItemError?`                    | Inserts many records from an array                                        |
| `batchUpdate` | `table`, `items`, `continueOnItemError?`                    | Updates many records from an array                                        |
| `batchUpsert` | `table`, `items`, `matchField`, `continueOnItemError?`      | Upserts many records, matched on a field                                  |
| `batchDelete` | `table`, `filter`, `limit?`                                 | Deletes the records matching the filter, up to a cap                      |

<!-- sovrium:options RecordActionSchema -->

`read` takes an `id`. `update` and `upsert` take an `id` or a `filter`; `list`, `aggregate` and `delete` a `filter`. `delete` is soft: the row stays recoverable.

## What a step returns

| Operator       | Output                                                               |
| -------------- | -------------------------------------------------------------------- |
| `read`, `list` | `{ record, records }`: the rows, and the first as `record`           |
| `create`       | the new record's `id`, at `{{<step>.result.id}}`                     |
| `update`       | `{ updated, ids }`; a filter matching nothing gives `{ updated: 0 }` |
| `upsert`       | `{ operation, id }`, `operation` being `created` or `updated`        |
| `aggregate`    | `{ rows }`                                                           |

Each record is what `GET /api/tables/<table>/records/<id>` answers: string ids, every field at `{{<step>.record.title}}`, `createdAt` and `updatedAt`. A `user` field reads as the person (`{{<step>.record.owner.email}}`). Test `{{<step>.records}}` with `isNotEmpty` to act only when rows were found.

:::details Surprises in record output

- Ids and relationship values are strings (`"12"`): compare them as strings.
- An attachment's `url` is a full address on `BASE_URL` when set, else a path.
- An empty template value written to a number, relationship or user column is stored as `NULL`. Text spelling JSON written to a `json` column is stored as JSON.
- A write starts the table's record automations, as an API write does.

:::

:::details Upgrading from before 0.30

| Before 0.30                                  | From 0.30                                            |
| -------------------------------------------- | ---------------------------------------------------- |
| `{{<step>.record.created_by}}`               | `{{<step>.record.createdBy}}`                        |
| `{{<step>.record.updated_by}}`               | `{{<step>.record.updatedBy}}`                        |
| `{{<step>.record.created_at}}`, `updated_at` | `{{<step>.record.createdAt}}`, `updatedAt`           |
| `{{<step>.record.deleted_at}}`               | not carried: a `read` or `list` returns live records |

:::

## Batches

The batch operators walk an `items` list, usually one template. Each stops at the first failing item unless `continueOnItemError: true`.

```yaml
- name: importRows
  type: record
  operator: batchCreate
  props:
    table: contacts
    items: '{{parseLeads.result}}'
    continueOnItemError: true
```

:::details When a batch is refused

- `batchUpsert` without `matchField`, the field that decides update or insert, is refused at validation.
- `batchDelete` past its `limit` fails the run and deletes nothing. On `list`, `limit` only truncates.

:::

## Reading a set with `list`

`list` filters, sorts and pages in the database. `fields` trims the output; it is not a permission boundary.

```yaml
- name: pendingOrders
  type: record
  operator: list
  props:
    table: orders
    filter:
      logic: and
      conditions:
        - { field: status, operator: equals, value: pending }
    sort:
      - { field: priority, direction: desc }
      - { field: created_at }
    fields: [reference, total, status]
    limit: 50
    offset: 0
```

:::details When a filter or sort is refused

- `matches` is refused in the `filter` of a `list`, `update`, `delete`, `batchDelete`, `upsert` or `aggregate` step. Test patterns in a `path` or `filter` condition.
- `in`, `notIn` and `notEquals` keep no row with an empty value; `notContains` keeps them.
- A `sort` field naming no column is refused, at start when written literally.
- When paging applies, an ascending `id` is added as the last sort key.

:::

## Figures without pulling rows: `aggregate`

`aggregate` returns figures over the matching records: `count`, `sum`, `avg`, `min`, `max`, or a percentile `p50` to `p99`. Each figure reads `<field>_<op>` (`duration_ms_p95`).

```yaml
automations:
  - name: performance-rollup
    trigger: { type: cron, expression: '*/15 * * * *' }
    actions:
      - name: rollup
        type: record
        operator: aggregate
        props:
          table: transactions
          groupBy: name
          aggregations:
            - { field: duration_ms, op: count }
            - { field: duration_ms, op: p95 }
```

:::details Limits of `aggregate`

- A figure over no values is `null`, never `0`. More than 500 groups fails the step.
- `sum`, `avg` or a percentile on a non-number field is refused at load.
- A `groupBy` field named `count`, or like one of the step's figures, is refused at load.

:::

## Who a record step acts as

A run nobody started (a schedule, a webhook, a record event) reads and writes as the system, every column included but the engine's own. A run started by hand acts as that person: her grants, row rules and field permissions apply, and a record they exclude fails with `Resource not found`, writing nothing.

:::details When a step is refused as a person

- A filter on a field she may not read fails before any record is looked up. A row a rule hides from her is not a target.
- A value another record already holds fails with `Resource not found`; an admin reading the run sees the reason.
- A run resumed after an approval acts as her; if she was banned meanwhile, it fails before its next step.
- A step writing an engine column the table does not declare (`id`, `created_at`, `created_by` …) fails with `Cannot write to readonly field '<name>'`. So does one writing a `created-at`, `updated-at` or `deleted-at` field the table declares, whatever its name, in every run.

:::

## A worked example

**Recipe: Sprint Rollover** moves a sprint's unfinished tasks into the next sprint every night, with three record steps.
