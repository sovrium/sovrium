# Approvals on Records & Tables

> Raise an approval request on one record or on whole tables, list it there, and freeze what it covers until someone decides.

Use when the person asks: "nobody may touch the contract while legal reviews it", "freeze the budget until finance approves", "show the approvals on the record".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] } # approvals need sign-in
automations:
  - name: legal-review
    trigger: { type: manual }
    actions:
      - name: legalReview
        type: approval
        operator: request
        props:
          approvers: [legal@riverside.example]
          message: 'Please review this contract'
          record: { table: contracts, id: '{{trigger.data.input.recordId}}', lock: true }
  - name: budget-review
    trigger: { type: manual }
    actions:
      - name: financeReview
        type: approval
        operator: request
        props:
          approvers: [finance@riverside.example]
          message: 'Please approve the 2027 budget'
          tables: { names: [budget_lines, budget_totals], lock: true }
tables:
  - { name: contracts, fields: [{ id: 1, name: title, type: single-line-text }] }
  - { name: budget_lines, fields: [{ id: 1, name: label, type: single-line-text }] }
  - { name: budget_totals, fields: [{ id: 1, name: label, type: single-line-text }] }
```

## Constraints on a record request

- A record button with `action: automation` starts the run, with the record at `{{trigger.data.input.recordId}}`.
- A request names `record` or `tables`, never both. `record.table` must be written literally, not as a template.
- A record that does not exist, or that the run may not read, fails the step before any approver is told.
- A record a waiting request already locks refuses a second locking request.
- A request reads `pending`, `approved`, `rejected`, `expired`, or `cancelled` when its run ended with no answer.
- Readers of the record read the message too. A confidential automation's requests are listed without it.

## Constraints of a lock

- While a locking request waits, every update and deletion of the record is refused with `409`, on every road (API, forms, imports, automations, agents, MCP) and for every account, admins included. Linking or unlinking it is refused too.
- Still passing a lock: values the app computes (formulas and AI fields); an account erasure, the table's `retention` window, and `sovrium seed --mode replace`, each closing the requests it reaches as `cancelled`.
- To free a stuck lock, cancel the run that raised the request. Deleting an approver does not free it; the `timeout` does.
- Allowed triggers: a manual run, a record button, a schedule, a webhook checking a secret or a session, a record or comment event on a table only signed-in accounts can write, or an automation started one of those ways. `sovrium validate` refuses every other trigger, a public function endpoint included. When the app allows anonymous sign-in, a guest account counts as not signed in.

## Constraints of a table freeze

- `tables.names` lists up to 20 tables, each written literally and once. With `lock: true`, nothing in them can be created, changed or deleted while it waits.
- The run must read every table named, or the step fails naming the first it may not read.
- A form writing to a frozen table keeps nothing and tells its respondent it is under review; a JSON client gets `409` with `error: "approval_lock"`.
- A deletion elsewhere whose cascade would reach a frozen table is refused whole.
- A table already frozen refuses a second locking request.
- `sovrium seed`, in any mode but `replace`, writes nothing and exits 1 when a table it would write is frozen.

## Prove it live

Whoever may read the record or table lists its requests, newest first: `GET /api/tables/contracts/records/42/approvals` for one record, `GET /api/tables/budget_lines/approvals` for a whole table. While `legalReview` waits, `PATCH /api/tables/contracts/records/42` answers `409`.
