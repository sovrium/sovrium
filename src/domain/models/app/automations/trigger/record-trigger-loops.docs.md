# Record Trigger Loops and Hidden Fields

> When an automation's own writes start other automations, which loops are refused or stopped, and which fields a record trigger never hands a run.

Use when the person asks: "my automation keeps triggering itself", "updating the record starts the automation again", "the run doesn't see the salary field", "one automation should update another table that has its own automation".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: status, type: single-select, options: [Open, Done] }
      - { id: 2, name: done_on, type: date }
automations:
  - name: stamp-done
    trigger:
      type: record
      table: tasks
      events: [update]
      watchFields: [status] # the step below writes done_on, not status: no loop
      condition:
        conditions:
          - { field: '{{trigger.data.record.status}}', operator: equals, value: Done }
    actions:
      - name: stamp
        type: record
        operator: update
        props: { table: tasks, id: '{{trigger.data.record.id}}', data: { done_on: '{{today}}' } }
```

## Constraints on loops

- A record an automation writes starts its table's record automations, as an API write would, from any step, loop or code.
- Refused at validation: a step that writes a field its own trigger watches (or its own table, with no `watchFields`); a `create` into the table that starts it; two automations whose writes start each other with no `condition`. A `condition` the written value can never meet makes the write safe.
- At run time a chain stops after four automation writes: the step that would go deeper fails without writing, and its run says why. A request to the app's own address past that limit answers `409`.

## Constraints on hidden fields

- A field whose `read` list names no role below the admin tier is never in the record, the previous record or a related record, and the run history never stores it. Read it with a `record/read` step.
- `trigger.user` still names the author when the table hides its author columns from non-admins: leave it out of anything sent to them.
- The trigger's own `condition` reads every field of a related record.

## Prove it live

`sovrium validate` refuses a step writing `status` under `watchFields: [status]`, naming the automation. With the config above, marking a task Done starts one run.
