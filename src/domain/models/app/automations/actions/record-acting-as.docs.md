# Record Actions: Who a Step Acts As

> Whose rights a record step uses: the system in a run nobody started, the person in a run she started by hand, and which engine columns no step writes.

Use when the person asks: "why does the automation say Resource not found?", "can the button only change what the user may change?", "why was my created date ignored?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields:
      [
        { id: 1, name: title, type: single-line-text },
        { id: 2, name: status, type: single-line-text },
      ]
automations:
  - name: close-task
    trigger: { type: manual } # started by hand: acts as that person
    actions:
      - name: close
        type: record
        operator: update
        props: { table: tasks, id: '{{trigger.data.id}}', data: { status: done } }
```

## Constraints

- A run nobody started (a schedule, a webhook, a record event) reads and writes as the system, every column included but the engine's own.
- A run started by hand acts as that person: her grants, row rules and field permissions apply, and a record they exclude fails with `Resource not found`, writing nothing.
- A filter on a field she may not read fails before any record is looked up. A row a rule hides from her is not a target.
- A value another record already holds fails with `Resource not found`, also when a code step's script makes the write and does not handle the refusal; an admin reading the run sees the reason.
- In an app with no `auth` block, a page button's run acts as the system; its answer still reads `Resource not found` for a value another record already holds.
- A run resumed after an approval acts as her; if she was banned meanwhile, it fails before its next step.
- A step writing an engine column the table does not declare (`id`, `created_at`, `created_by` …) fails with `Cannot write to readonly field '<name>'`.
- A value for a `created-at`, `updated-at` or `deleted-at` field the table declares, or for a field named after one, is dropped in every run: the step writes the rest and the engine keeps the date.

## Prove it live

Sign in as a viewer and run `close-task` on a task: the run fails with `Resource not found` and the task keeps its status; run it as an admin and the status reads `done`.
