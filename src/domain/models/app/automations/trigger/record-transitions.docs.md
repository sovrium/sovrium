# Record Transitions and Views

> Start an automation once when a record changes to a value, or when a write brings a record into a view's filter.

Use when the person asks: "only the first time an order is paid", "not every time it's edited", "when a deal enters closing this week, tell sales", "when a ticket becomes urgent".

## Operation

`add_automation` with `when: changed` and `if` starts when the record changes so that the condition holds:

```bash
sovrium op add_automation --json '{"name": "Tell sales", "entity": "Deals", "when": "changed", "if": [{"detail": "Stage", "is": "equal-to", "value": "Won"}], "do": "email", "to": "sales@riverside.example", "subject": "Deal {Name} won", "message": "Congratulations."}'
```

A view entry: edit the config.

## Config

```yaml
tables:
  - name: deals
    fields:
      - { id: 1, name: stage, type: single-select, options: [Lead, Proposal, Won] }
      - { id: 2, name: closes_on, type: date }
    views:
      - {
          id: closing-this-week,
          name: Closing this week,
          filters: { and: [{ field: closes_on, operator: lessThan, value: '$today+7d' }] },
        }
automations:
  - name: deal-won
    trigger:
      type: record
      table: deals
      events: [update]
      condition: # now Won, and not Won before
        conditions:
          - { field: '{{trigger.data.record.stage}}', operator: equals, value: Won }
          - { field: '{{trigger.data.previousRecord.stage}}', operator: notEquals, value: Won }
    actions:
      - name: tellSales
        type: email
        operator: send
        props:
          {
            to: sales@riverside.example,
            subject: 'Deal won',
            body: 'Deal {{trigger.data.record.id}} is won.',
          }
  - name: deal-closing
    trigger: { type: record, table: deals, events: [enter], view: closing-this-week }
    actions:
      - name: tellSales
        type: email
        operator: send
        props:
          {
            to: sales@riverside.example,
            subject: 'Deal closing',
            body: 'Deal {{trigger.data.record.id}} closes this week.',
          }
```

## Constraints on transitions

- `{{trigger.data.previousRecord.<field>}}` reads the record before an `update`. On a `create` or `delete` it reads empty, so `notEquals Won` holds there.
- "Now Won and not Won before" starts one run when the deal is won, and none for later edits.

## Constraints on views

- `events: [enter]` with `view` starts a run each time a write brings a record into the view's filter: an update that makes it match, or a record created already matching. Staying in, leaving and deleting start nothing.
- Refused at load: `enter` without `view`, `view` without `enter`, a view the table does not declare, a SQL view, a filter on `$currentUser`, or on a lookup, rollup or count field.
- A filter on a relative date (`$today`) is judged at the moment of the write. It does not fire as time passes: for that, use a schedule.
- The filter is judged as the system: row rules and field permissions hide no record from it.

## Prove it live

Move a deal to Won: one run. Edit its amount: no new run. Create a deal closing tomorrow: `deal-closing` runs once.
