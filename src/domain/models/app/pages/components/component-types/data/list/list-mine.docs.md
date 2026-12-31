# A Reader's Own Rows in a List

> `dataSource.mine`: each reader's own related row on every item of a list, a gallery or a progress bar, and a toggle that creates or deletes it.

Use when the person asks: "let each employee tick off their onboarding steps", "a Mark complete button on every lesson", "show which courses I'm enrolled in", "a personal to-do list".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: onboarding_steps
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: position, type: integer }
    permissions: { read: authenticated }
  - name: step_ticks
    fields:
      - {
          id: 1,
          name: step,
          type: relationship,
          relatedTable: onboarding_steps,
          relationType: many-to-one,
        }
      - { id: 2, name: member, type: user }
      - { id: 3, name: ticked_by, type: created-by } # erasing her account deletes her ticks
    permissions: { read: authenticated, create: [admin, member], delete: [admin, member] }
pages:
  - name: onboarding
    path: /onboarding
    access: authenticated
    components:
      - type: list
        props: { id: checklist } # the toggle refreshes this list alone
        dataSource:
          table: onboarding_steps
          sort: [{ field: position, direction: asc }]
          mine: { table: step_ticks, link: step, user: member, as: ticked }
        children:
          - { type: text, content: $record.title }
          - type: badge
            content: Done
            visibility: { record: { field: ticked, isNotEmpty: true } } # only once ticked
          - type: button
            content: Tick
            props: { aria-label: Tick or untick this step }
            action:
              type: crud
              operation: toggle
              table: step_ticks
              mine: ticked
              onSuccess:
                created: { toast: { variant: success, message: Step done } }
                deleted: { toast: { message: Step back on your list } }
```

## Constraints

- `mine.table` holds the rows, `link` is its field pointing at the item, `user` its field naming the person. `$record.<as>` is the row's id, empty when she has none; `$record.<as>.<field>` reads one of its fields.
- The `crud` `toggle` creates the row, or deletes it when it exists. The button says its state through `aria-pressed`.
- `onSuccess` may be split by direction (`created`, `deleted`); a plain `onSuccess` applies to both.
- `mine` works on `list`, `gallery` and `progress`.
- Refused when the config loads: `mine` beside `listDisplay.itemTemplate`. Draw the items from `children`.
- The toggle writes under the related table's create and delete permissions. A reader without them writes nothing, and the action's `onError` answers.
- Without a `props.id` on a server-drawn list, a toggle reloads the whole page.
- On a record page, read the reader's row of that one record through a list filtered to `id` equals `$record.id`, with `mine`.
- Another reader's ticks never show. Declare a `created-by` field on every table of per-reader ticks, so erasing an account removes its ticks and leaves others' in place.

## Prove it live

Sign in, open `/onboarding` and press **Tick** on a step: "Step done" shows and the step reads Done; another account still sees it unticked.
