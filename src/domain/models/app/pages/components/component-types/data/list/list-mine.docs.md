# A Reader's Own Rows in a List

> `dataSource.mine`: each reader's own related row on every item of a list, a gallery or a progress bar, and a toggle that creates or deletes it.

`dataSource.mine` gives each item the reader's own related row: her completion of a lesson, her enrolment in a course. A `crud` toggle creates that row, or deletes it when it exists.

```yaml
- type: list
  dataSource:
    table: lessons
    mine: { table: completions, link: lesson, user: member, as: done }
  children:
    - { type: text, content: $record.title }
    - type: button
      content: Mark complete
      visibility: { record: { field: done, isEmpty: true } } # only while not done
      action: { type: crud, operation: toggle, table: completions, mine: done }
```

`table` holds the rows, `link` is its field pointing at the item, and `user` its field naming the person. `$record.done` is the row's id, empty when she has none, and `$record.done.<field>` reads one of its fields. The toggle button says its state through `aria-pressed`.

Its `onSuccess` may be split by direction: `created` for the press that makes the row, `deleted` for the press that removes it. A plain `onSuccess` applies to both.

```yaml
- type: button
  content: Done
  action:
    type: crud
    operation: toggle
    table: completions
    mine: done
    onSuccess:
      created: { toast: { variant: success, message: Lesson marked complete } }
      deleted: { toast: { message: Lesson back on your list } }
```

:::details When `mine` is refused or writes nothing

- `mine` beside `listDisplay.itemTemplate` is refused when the config loads. Draw the items from `children`.
- The toggle writes under the related table's create and delete permissions. A reader without them writes nothing, and the action's `onError` answers.
- Without a `props.id` on a server-drawn list, a toggle reloads the whole page. Give the list a `props.id` to refresh it alone.
- `mine` works on `list`, `gallery` and `progress`.
- On a record page, read the reader's row of that one record through a list filtered to `id` equals `$record.id`, with `mine`.

:::

## A to-do list on a page

Each reader ticks her own steps. The steps are rows of one table. Each tick is a row of a second table with a relationship to the step, a `user` field naming the reader and a `created-by` field.

```yaml
tables:
  - id: 1
    name: onboarding_steps
    fields:
      - { id: 1, name: title, type: single-line-text }
      - { id: 2, name: position, type: integer }
    permissions: { read: authenticated }
  - id: 2
    name: step_ticks
    fields:
      - id: 1
        name: step
        type: relationship
        relatedTable: onboarding_steps
        relationType: many-to-one
      - { id: 2, name: member, type: user }
      - { id: 3, name: ticked_by, type: created-by } # erasing her account deletes her ticks
    permissions:
      read: authenticated
      create: [admin, member]
      delete: [admin, member]
pages:
  - name: onboarding
    path: /onboarding
    access: authenticated
    components:
      - type: list
        props: { id: checklist }
        dataSource:
          table: onboarding_steps
          sort: [{ field: position, direction: asc }]
          mine: { table: step_ticks, link: step, user: member, as: ticked }
        children:
          - type: text
            element: p
            content: $record.title
            props: { className: line-through text-muted-foreground }
            visibility: { record: { field: ticked, isNotEmpty: true } }
          - type: text
            element: p
            content: $record.title
            visibility: { record: { field: ticked, isEmpty: true } }
          - type: button
            content: Done
            props: { aria-label: Tick or untick this step }
            action: { type: crud, operation: toggle, table: step_ticks, mine: ticked }
```

Another reader's ticks never show. Declare a `created-by` field on every table of per-reader ticks, so erasing an account removes its ticks and leaves others' in place.
