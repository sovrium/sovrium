# Record Actions

> Create, read, update, upsert and delete table records from a workflow, under the same access rules and validation as the records API.

Use when the person asks: "log every new order in the activity table", "mark the invoice as sent when the email goes", "create the client if it does not exist yet", "set the done date when the task is closed".

## Operation

Setting one detail of the record that started the automation: `add_automation` with `do: set`:

```bash
sovrium op add_automation --json '{"name": "Stamp done date", "entity": "Tasks", "when": "changed", "if": [{"detail": "Status", "is": "equal-to", "value": "Done"}], "do": "set", "set": {"detail": "Done on", "value": "today"}}'
```

Writing another table, reading, upserting or deleting: No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: orders
    fields: [{ id: 1, name: reference, type: single-line-text }]
  - name: activity_log
    fields:
      - { id: 1, name: action, type: single-line-text }
      - { id: 2, name: order_id, type: single-line-text }
      - { id: 3, name: occurred_at, type: datetime }
automations:
  - name: log-order
    trigger: { type: record, table: orders, events: [create] }
    actions:
      - name: logActivity
        type: record
        operator: create # or read, update, upsert, delete
        props:
          table: activity_log
          data: { action: order.created, order_id: '{{trigger.record.id}}', occurred_at: '{{now}}' }
```

<!-- sovrium:options RecordActionSchema -->

## Constraints on operators

- `create` (`table`, `data`) inserts one record; its `id` is at `{{<step>.result.id}}`.
- `read` (`table`, `id`) reads one record by primary key.
- `update` (`table`, `data`, `id` or `filter`) updates that record or the records matching the filter, and answers `{ updated, ids }`; a filter matching nothing gives `{ updated: 0 }`.
- `upsert` (`table`, `data`, `id` or `filter`) updates if a match exists, otherwise creates, and answers `{ operation, id }`, `operation` being `created` or `updated`.
- `delete` (`table`, `filter`) soft-deletes the records matching the filter: the row stays recoverable.
- An `update`, `upsert` or `delete` whose filter leaves out nothing fails before any record is touched: `notIn` with an empty list or an empty value, `notEquals` with an empty value on an `id`, a relationship, a number, a date, a checkbox, a multi-select or a multi-person `user`. In a run started by hand, so does leaving out a linked record its starter may not read; the message is the same as for a value that is no id.
- `list` and `aggregate`: see **Record Actions: Lists and Figures**. `batchCreate`, `batchUpdate`, `batchUpsert`, `batchDelete`: see **Record Actions: Batches**. Whose rights a step uses: see **Record Actions: Who a Step Acts As**. A worked example: **Recipe: Sprint Rollover**.

## Constraints on what a step returns

- `read` and `list` answer `{ record, records }`: the rows, and the first as `record`. Test `{{<step>.records}}` with `isNotEmpty` to act only when rows were found.
- Each record is what `GET /api/tables/<table>/records/<id>` answers: string ids, every field at `{{<step>.record.title}}`, `createdAt` and `updatedAt`. A `user` field reads as the person (`{{<step>.record.owner.email}}`).
- Ids and relationship values are strings (`"12"`): compare them as strings.
- An attachment's `url` is a full address on `BASE_URL` when set, else a path.
- An empty template value written to a number, relationship or user column is stored as `NULL`. Text spelling JSON written to a `json` column is stored as JSON.
- A write starts the table's record automations, as an API write does.
- Since 0.30, write `createdBy`, `updatedBy`, `createdAt`, `updatedAt` (not `created_by`, `updated_by`, `created_at`, `updated_at`); `deleted_at` is not carried: a `read` or `list` returns live records.

## Prove it live

Add an order: the `activity_log` table gains a row with `order.created` and the order's id, and the run shows `{{logActivity.result.id}}`.
