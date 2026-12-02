# Selection Fields

> The four selection field types: checkbox, single-select, multi-select and status.

Four field types let a record choose from a fixed list. Each also takes the base field properties every type shares.

| Type            | Stores                                          |
| --------------- | ----------------------------------------------- |
| `checkbox`      | A boolean true/false value.                     |
| `single-select` | One option chosen from a predefined list.       |
| `multi-select`  | Multiple options chosen from a predefined list. |
| `status`        | One option, named as a workflow state.          |

## Option grammar

`single-select`, `multi-select` and `status` share one grammar for `options`. Every option is **either a bare string, or an object**, and the two forms mix freely in the same list.

| Form                        | Use it when                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------- |
| `Draft`                     | The stored value is also the display label, and needs no colour.                   |
| `{ value, label?, color? }` | The option needs a display label, a translation key, a colour, or any combination. |

| Key     | Description                                                                                                                     |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `value` | Required. The value stored in the database and enforced by the column constraint. Values must be unique across the option list. |
| `label` | Optional display text. May be a `$t:` translation key. Defaults to `value`.                                                     |
| `color` | Optional hex code `#RRGGBB` painted as the option's chip fill.                                                                  |

```yaml
options:
  - Draft # bare string
  - { value: review, label: In review }
  - { value: published, label: '$t:statusPublished', color: '#10B981' }
```

Only `value` is stored. Renaming a `label` or `color` is safe, while renaming a `value` is a migration.

## `checkbox`

A true or false value, stored as a real boolean.

<!-- sovrium:options CheckboxFieldSchema -->

```yaml
- { id: 1, name: is_active, type: checkbox, default: true }
```

## `single-select`

One option from the list. A value outside it is refused on every write, the API included.

<!-- sovrium:options SingleSelectFieldSchema -->

```yaml
- id: 2
  name: priority
  type: single-select
  options:
    - { value: low, color: '#94a3b8' }
    - { value: high, color: '#ef4444' }
```

## `multi-select`

Several options from the list.

<!-- sovrium:options MultiSelectFieldSchema -->

```yaml
- id: 3
  name: tags
  type: multi-select
  options: [design, engineering, sales]
```

## `status`

One option, named as a workflow state. It works like a `single-select`, and boards and view colours pick it as the workflow field.

<!-- sovrium:options StatusFieldSchema -->

```yaml
- id: 4
  name: stage
  type: status
  options:
    - { value: todo, label: To do }
    - { value: doing, label: In progress, color: '#f59e0b' }
    - { value: done, label: Done, color: '#10b981' }
```
