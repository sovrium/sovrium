# Project status

> Give every project a status chosen from a fixed list, such as To do, In progress and Done.

Use when the person asks: "add a status to my projects", "mark tasks as to do, in progress or done", "track where each job stands".

## What it means

A status is a `single-select` field: one value from a fixed list of `options`. A `default` gives each new record its first status.

## Config

```yaml
tables:
  - name: projects
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - id: 2
        name: status
        type: single-select
        options: [To do, In progress, Done]
        default: To do
        required: true
```

## Engine features

- **Selection Fields**: `single-select`, its `options` and `default`.
- **Views**: a view filtered on `status` lists one stage.

## Prove it live

`sovrium validate` passes. In the operator console (`/_admin`, once the app has `auth`), a new project starts at `To do`, and the Status cell offers the three options.

## When they say it's wrong

- "I need a Blocked status": add `Blocked` to `options`; existing records keep their value.
- "A project can have several tags": add a `multi-select` field instead of changing `status`.
- "Show projects as columns by status": see **Deals board by stage**.
