# Stamp the date when done

> Record the day a task is marked done, without anyone typing it.

Use when the person asks: "record the date when a task is marked done", "keep when each job was finished", "save the completion date automatically".

## What it means

"Marked done" is `status` changing to `Done`. A record trigger watches that change and an `update` step writes today's date into `completed_on` on the same record.

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: status, type: single-select, options: [To do, Doing, Done], default: To do }
      - { id: 3, name: completed_on, type: date }
automations:
  - name: stamp-completed-on
    trigger:
      type: record
      table: tasks
      events: [update]
      watchFields: [status]
      condition:
        conditions: [{ field: '{{trigger.data.record.status}}', operator: equals, value: Done }]
    actions:
      - name: stamp
        type: record
        operator: update
        props:
          table: tasks
          id: '{{trigger.data.record.id}}'
          data: { completed_on: '{{today "Europe/Paris"}}' }
```

## Engine features

- **Record & Comment Triggers**: `watchFields` and `condition`.
- **Record Actions**: `update` by `id`.
- **Template Helpers**: `today` with a time zone.

## Prove it live

`sovrium automations test stamp-completed-on --input run.json`, with a task `{ "id": "1", "status": "Done" }` under `trigger.record`, fills its Completed on with today's date.

## When they say it's wrong

- "Show what was finished this week": a view filtered on `completed_on`, `greaterThanOrEqual`, `$today-7d`.
- "Keep the time too": make `completed_on` a `datetime` and write `'{{now}}'`.
