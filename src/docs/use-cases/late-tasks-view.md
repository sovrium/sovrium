# Late tasks view

> A saved view that lists only the tasks past their due date and not done.

Use when the person asks: "show me only the tasks that are late", "a list of overdue jobs", "what is past its deadline".

## What it means

Late means `due_on` is before today and `status` is not `Done`. A view is a named filter on a table; `$today` is read again each time the view is opened.

## Config

```yaml
tables:
  - name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
      - { id: 2, name: due_on, type: date }
      - { id: 3, name: status, type: single-select, options: [To do, Doing, Done], default: To do }
    views:
      - id: late
        name: Late
        filters:
          and:
            - { field: due_on, operator: lessThan, value: $today }
            - { field: status, operator: notEquals, value: Done }
        sorts:
          - { field: due_on, direction: asc } # the oldest first
```

## Engine features

- **Views**: filters, sorts and relative dates.
- **Relative Dates** (`pages/pages-relative-dates`): `$today`, `$today+7d`.
- **Tables & Filter Bars**: a page `table` bound to the view.

## Prove it live

`sovrium validate` passes. In the operator console (`/_admin`, once the app has `auth`), the table's Late view lists a task due yesterday and leaves out one due tomorrow or marked Done.

## When they say it's wrong

- "Include what is due this week": `value: $today+7d`.
- "Only my late tasks": add `{ field: owner, operator: equals, value: $currentUser.id }` with a `user` field `owner`.
