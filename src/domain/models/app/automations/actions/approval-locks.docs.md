# Approvals on Records & Tables

> Raise an approval request on one record or on whole tables, list it there, and freeze what it covers until someone decides.

`props.record` raises an approval request on one record, and `lock: true` freezes the record while it waits.

```yaml
- name: legalReview
  type: approval
  operator: request
  props:
    approvers: [legal@acme.example]
    message: 'Please review this contract'
    record:
      table: contracts
      id: '{{trigger.data.input.recordId}}'
      lock: true
```

A record button with `action: automation` starts the run, with the record at `{{trigger.data.input.recordId}}`. Whoever may read the record or table can list its requests, newest first:

```bash
curl -fsS '/api/tables/contracts/records/42/approvals' # one record
curl -fsS '/api/tables/budget_lines/approvals' # a whole table
```

:::details When a record request is refused

- A record that does not exist, or that the run may not read, fails the step before any approver is told.
- A record a waiting request already locks refuses a second locking request.
- A request reads `pending`, `approved`, `rejected`, `expired`, or `cancelled` when its run ended with no answer.
- Readers of the record read the message too. A confidential automation's requests are listed without it.

:::

## What a lock refuses

While a locking request waits, every update and deletion of the record is refused with `409`, on every road (API, forms, imports, automations, agents, MCP) and for every account, admins included. Linking or unlinking it is refused too.

:::details What still passes a lock

- Values the app computes: formulas and AI fields.
- An account erasure, the table's `retention` window, and `sovrium seed --mode replace`. Each closes the requests it reaches as `cancelled`.
- To free a stuck lock, cancel the run that raised the request. Deleting an approver does not free it; the `timeout` does.

:::

:::details Which triggers may raise a locking request

- A manual run, a record button, a schedule, a webhook checking a secret or a session, a record or comment event on a table only signed-in accounts can write, or an automation started one of those ways. `sovrium validate` refuses every other trigger, a public function endpoint included.
- When the app allows anonymous sign-in, a guest account counts as not signed in.
- `record.table` must be written literally, not as a template.

:::

## Whole tables

`tables.names` raises the request on up to 20 tables, each written literally and once. With `lock: true`, nothing in them can be created, changed or deleted while it waits.

```yaml
- name: financeReview
  type: approval
  operator: request
  props:
    approvers: [finance@acme.example]
    message: 'Please approve the 2027 budget'
    tables:
      names: [budget_lines, budget_totals]
      lock: true
```

A request names `record` or `tables`, never both.

:::details What a table freeze refuses

- The run must read every table named, or the step fails naming the first it may not read.
- A form writing to a frozen table keeps nothing and tells its respondent it is under review; a JSON client gets `409` with `error: "approval_lock"`.
- A deletion elsewhere whose cascade would reach a frozen table is refused whole.
- A table already frozen refuses a second locking request.
- `sovrium seed`, in any mode but `replace`, writes nothing and exits 1 when a table it would write is frozen.

:::
