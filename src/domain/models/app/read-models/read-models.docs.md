# Read Models

> Declare a read across several tables once, under a name, and bind components to it. Each reader gets the rows and columns her own permissions allow.

A read model is one named read across your tables: each client with what it still owes, the pipeline per owner, a project with its open tasks. You declare it at the root of the config:

```yaml
name: my-app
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
```

A component shows it with `dataSource: { readModel: unpaid-by-client }`. `GET /api/read-models/unpaid-by-client` answers the same rows as `{ rows, pagination }`, with any params as query parameters.

:::details The API: paging, sorting and the shape of a row

- `limit`: rows per page, 1 to 100, 20 when left out. Never more rows in all than the read model's own `limit`.
- `offset`: at most 10,000. A deeper page answers 400 naming `offset`. Narrow the read with a param, or export the table.
- `sort`: `<column>:asc` or `<column>:desc`, over a column of the answer other than an include. The declared `sort` applies otherwise. Ties are broken by record id, or by the groups.
- A row of a read model that does not group keeps its record's `id`. A grouped row has none.
- An id, and a link to one record listed in `fields` or used as a group, read as the records API spells them: the id as text (`"3"`).
- When the link's relationship field declares a `displayField` the reader may read, the row carries the linked record's label under `_display.<field>`, grouped rows included.
- An unknown read model and one the reader may not read answer the same 404, before any param is looked at.
- The `X-Sovrium-Read-Set` header names the tables the answer read. For `code`, these are the tables the run read and, among those the reader may read, the tables its rows draw a value from (a lookup, rollup or count, a linked record's label).
- `POST /api/reads` takes a read model as one of its reads, each counted against the reader's read budget.

:::

## Binding a component

Give the component `{ readModel, params }`. It draws the answer's columns by name, and a `kpi` also names the column it shows:

```yaml
pages:
  - name: client
    path: /clients/:client
    components:
      - type: kpi
        label: Unpaid
        dataSource:
          { readModel: client-balance, params: { client: $param.client }, value: unpaid_total }
      - type: table
        dataSource:
          readModel: client-invoices
          params: { client: $param.client, status: unpaid }
```

The page reads each read model as it is drawn, as the reader. There is nothing to set for freshness: every read runs the read model again, and after a write on the page the bound components read again and show the new answer.

:::details Binding rules, row windows, loading and failure

- `table`, `list`, `gallery`, `kanban`, `event-calendar`, `timeline`, `chart`, `kpi`, and a `container` with a row template take a read model.
- A read model only reads. A `form` never takes one, and a grid bound to one offers no new row, no editing and no delete.
- A param value is a literal, `$param.<segment>` of the page path, or `$currentUser.<path>`. A read model's own conditions read `$currentUser.id` or `$currentUser.role`.
- Each value is resolved for the request and handed over as one value, which the read model checks against the param's type.
- A page whose binding needs `$currentUser` is not drawn for a visitor. It answers 401, as a page with a `$currentUser` filter does.
- `sovrium validate` and the server refuse, naming what is wrong: a read model the app does not declare, a param it does not take, a required param left out, a column its answer does not have, a `form` given a read model, and a grid set to `readOnly: false` over one.

- A `kpi` shows the first row.
- A `table` pages through the answer 20 rows at a time, or by its own `pagination.pageSize`. A click on a column header orders the whole answer by that column.
- Every other component draws up to 100 rows, the most one read answers. Give the read model a `limit` or a param to keep it to what the screen shows.
- A `summary` footer on a `table` totals the answer only when the grid holds all of it. Over several pages it shows no figure. For a total over a long answer, declare a metric on a read model without `groupBy` and show it in a `kpi`.
- A `kpi`, a `table`, a `chart` and a `kanban` arrive with their rows and send no request when they start.
- A `list` and a `container` row template are in the page's HTML, readable before any script runs.
- A `gallery`, an `event-calendar` and a `timeline` read when they start, as they do over a table.
- Two components asking the same read model with the same params share one read.
- An answer too large for the page is read just after the page arrives, in one request with the others left out.
- After a write, a `container` row template shows the new answer only on the next page load.
- A failed read never fails the page. The rest is drawn, and the component says it could not load.
- A param the read model refuses (a path segment of the wrong type) is refused on every read, so there is no Retry. Correct the address or the binding.
- A `code` read model told to wait (`429` or `503`) offers a Retry.
- A reader the read model does not serve sees no row of it, and a figure shows a dash.

:::

## Params

A read model declares the inputs it takes, each with a type. A condition reads one as `$params.<name>`, code as `context.params.<name>`, and the API takes them as query parameters:

```yaml
readModels:
  - name: client-invoices
    kind: query
    params:
      - { name: client, type: id, required: true }
      - { name: status, type: text }
    table: invoices
    fields: [number, amount, status]
    where:
      - { field: client, operator: eq, value: $params.client }
      - { field: status, operator: eq, value: $params.status }
```

An optional param left out drops the conditions that read it, so this one lists every invoice of the client when no status is given.

:::details When a param is refused

- A value is checked against its type and compared as a value, never pasted into a query.
- A required param left out, a value of the wrong type, or a param the read model does not declare answers 400 `{ error, param }` naming it.
- `limit`, `offset` and `sort` are the engine's and cannot be param names.
- `between` and `in` take a list written in the config. `sovrium validate` refuses a param or `$currentUser` given to them. For a range chosen at read time, write two conditions, `gte` and `lte`, each with its own param.

:::

## The `code` kind

Prefer `query`: it is declared, never SQL, costs a few database statements whatever the number of rows, runs the same on SQLite and PostgreSQL, and `sovrium validate` checks every name it uses. For what it cannot say, a `code` read model is TypeScript that only reads:

```yaml
readModels:
  - name: account-health
    kind: code
    params:
      - { name: account, type: id, required: true }
    reads: [tickets]
    code: |
      async function execute(context) {
        const tickets = await context.actions.record.list({
          table: 'tickets',
          filter: { conditions: [{ field: 'account', operator: 'equals', value: context.params.account }] },
        })
        const open = tickets.records.filter((ticket) => ticket.status !== 'closed').length
        return { account: context.params.account, open_tickets: open, health: open > 1 ? 'at risk' : 'healthy' }
      }
```

`execute(context)` returns a list of rows, or one row. `context.actions.record` offers `list`, `read` and `aggregate`, each judged as the records API judges the reader. `reads` lists the tables the code reads.

:::details What the code may do, its limits, 429, 503 and the run history

- It sees only `context.params` and `context.actions.record.list`, `.read` and `.aggregate`. No network, file, environment variable, timer or module.
- Each record read applies the reader's table access, row rules and field permissions, and a visitor's rules for a visitor.
- Creating, updating or deleting a record, or calling `http`, an AI, an email, a connection or another automation, fails the run, naming the action. Nothing is written or sent, even when the code catches the error.
- A run that reads a table outside `reads` fails, naming it. `reads` is a check, never a grant.
- A reader who may read none of its tables gets the 404 of an unknown name, and the code does not run. Params are checked before it runs.
- `sovrium validate` and app start type-check the code. Params are typed as declared: `text` and `id` as text, `date` as ISO 8601 text, `number`, `boolean`. Anything else (`context.log`, `context.inputData`, a record write) refuses the config, naming the read model. Code that reaches an action past the type check still fails the run.

- Each run has a fresh worker: 10 seconds, 100 record reads, and 10,000 rows and 4 MB in its answer.
- A run past a limit answers the reader the same `500` as a crash. The run history names the read model and the limit, for the operator.
- A `sort` naming a column the rows lack is refused after the run, `400` naming `sort`.
- Its answer is paged and ordered by `limit`, `offset` and `sort` after the code returns, over the columns of the rows it returned.
- The server runs as many code runs at once as it may use CPU cores, at least 2. `SOVRIUM_CODE_READ_MODEL_CONCURRENCY` sets another number. A `query` read model takes no slot.
- A read that finds every slot taken waits at most 2 seconds, then answers `503` with `Retry-After`. So does a read that arrives when the queue of waiting reads is full.
- One reader holds at most 4 runs at once, a visitor's address 2. A read beyond that share answers `429` with `Retry-After` at once. Visitors together hold at most half the slots.
- A refused read never ran and keeps no run in the history.
- A failed run answers 500 and is kept in full in the run history, under the read model's name. A read model may not share its name with an automation.
- A failure is kept once per read model, kind of failure and clock hour. A refused action, a table read outside `reads`, each limit, and an error the code threw are each a kind.
- A repeat within the hour keeps no new run. It adds one to the kept run's `occurrences` and moves its end time.
- A successful run is counted, never kept. A `query` read model writes nothing to the run history.

:::

## What each reader sees

A read model runs as the person reading it. The read access, row rules and field permissions of its base table and of every table it includes apply.

:::details What a reader's permissions remove

- A reader who may not read the base table gets a 404, the same as for an unknown name.
- A figure counts only the rows she may read.
- A field she may not read is absent from her rows, with every figure or computed column that uses it.
- Linked records from a table she may not read are absent, as are those reached through a relationship field she may not read.
- Grouping by a field she may not read answers her a 404, and so does a param that sets a condition on such a field.
- A declared order over a column she does not get is dropped. Asking to sort by one is refused as an unknown column.
- A condition the author wrote on a field she may not read still filters her rows, as a view's filter does. She never gets the field. `sovrium validate` names each such read model, the field and who may not read it, and the config still loads.
- A visitor reads a read model only when every table it reads is open to visitors (for `code`, every table of its `reads`).

:::

## Writing a `query` read model

:::details Includes, date groups and outside databases

- An include follows a relationship field of the base table, many-to-many too. Its `fields` answer an object for a link to one record, or a list of at most the first 100 linked records, by id. Its `metrics` are a per-record rollup over all of them.
- Every condition applies, in the page filter vocabulary. Computed columns use the formula language.
- A date `groupBy` field may be cut by `day`, `week` (from Monday), `month`, `quarter` or `year`. Each bucket is named by its first day, `YYYY-MM-DD`.
- A date is a calendar day. A date-time is cut at midnight in the instance's zone, `SOVRIUM_TIMEZONE` (UTC when unset).
- A date-time field with its own `timeZone` is cut in that zone. A `local` field is cut in the instance's zone, since one answer serves every reader.
- Zone rules apply from 1970 to 2100. Outside that range, SQLite uses the offset of the nearest year in it.
- `sovrium validate` and the server refuse a read model of either kind whose table, included table or `reads` is served from an outside database, naming the read model and the table.

:::

<!-- sovrium:options ReadModelQuerySchema depth=2 -->
<!-- sovrium:options ReadModelCodeSchema depth=2 -->

## From a webhook automation

A page reading a webhook automation of its own app through `dataSource.system` keeps working. When every step only reads (record reads, code, conditions, the webhook answer), `sovrium validate` prints a `Warning:` naming the automation and the page.

The same read as a read model runs with each reader's permissions and writes no run. An automation that writes, sends, calls a connection or asks an AI gets no warning.
