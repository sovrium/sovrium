# Record & Comment Triggers

> Start an automation when a record of a table is created, changed, deleted or restored, with the fields to watch and the condition the record must meet.

Use when the person asks: "when an order is paid, do something", "every new client gets a welcome email", "when a task is deleted, tell the owner", "stamp the date when a deal changes stage".

## Operation

`add_automation` with `when: added` or `when: changed` (with `if`, it starts when the record changes so that it holds), then `do: email` or `do: set`:

```bash
sovrium op add_automation --json '{"name": "Stamp paid date", "entity": "Orders", "when": "changed", "if": [{"detail": "Status", "is": "equal-to", "value": "Paid"}], "do": "set", "set": {"detail": "Paid on", "value": "today"}}'
```

A delete, a restore, or any other step: edit the config.

## Config

```yaml
tables:
  - name: orders
    fields:
      - { id: 1, name: status, type: single-select, options: [New, Paid, Shipped] }
      - { id: 2, name: paid_on, type: date }
automations:
  - name: stamp-paid-date
    trigger:
      type: record
      table: orders
      events: [update] # create, update, delete, restore
      watchFields: [status] # only when status was touched
      condition: # ...and the record now reads Paid
        conditions:
          - { field: '{{trigger.data.record.status}}', operator: equals, value: Paid }
    actions:
      - name: stamp
        type: record
        operator: update
        props: { table: orders, id: '{{trigger.data.record.id}}', data: { paid_on: '{{today}}' } }
```

<!-- sovrium:options RecordTriggerSchema -->

## Constraints

- One run per record per event, whichever way it was written: API, page, import, MCP, another automation.
- `watchFields` asks what changed; `condition` asks what the record looks like now. `condition` alone fires on every edit of a matching record. In it, a value may be a relative date (`$today`, `$today+7d`), read when the record is written.
- A number in a `condition`: `{ field: amount, operator: greaterThan, value: 1000 }` compares as a number. `'{{trigger.data.record.amount}}'` compares as text, where 900 is more than 1000.
- `restore` (from the trash) is not a `create`, and `watchFields` does not apply to it.
- `sovrium seed` starts nothing, nor does an import into a table with `import: { fireEvents: false }`.
- The write answers before its runs start: read the run history for the outcome.
- Runs of different writes overlap up to `concurrency.limit` (default 5), each reading the record as its own write left it. Set `1` to run one at a time.
- The automations one write starts run in the order they are declared, so a later one reads what an earlier one wrote. The writes of one record start their automations in the order they were made.
- Starting only on a change of value, or when a record enters a view: **Record Transitions and Views**. Writes by other automations, and fields a run never sees: **Record Trigger Loops and Hidden Fields**. Comments: **Comment Trigger**.

## Constraints on what the run reads

- The record is at `{{trigger.data.record.<field>}}` (or `{{trigger.record.<field>}}`): the stored row, with `id`, timestamps and defaults. `{{trigger.data.status}}` does not resolve.
- `{{trigger.data.previousRecord.<field>}}`: the record before an `update`; empty on other events. `{{trigger.data.records}}`: every row of a batch write.
- `{{trigger.user.id}}`, `role`, `email`, `name`, `language` name who wrote. Written by an automation, `id` and `role` read `system`; a form submission or anonymous visitor has no `trigger.user`.
- A `user` field holds the person (`{{trigger.data.record.assignee.email}}`), a many-to-one `relationship` the related row (`.customer.name`); read alone, either is its id. A many-to-many field is its list of ids.

## Prove it live

Change an order's status to Paid: the automation's run history shows one run and the order's `paid_on` is today. Correcting the order's address starts nothing.
