# Selection Fields

> The four selection field types: checkbox, single-select, multi-select and status.

Use when the person asks: "add a status to orders: new, paid, shipped", "tag each article with topics", "a yes/no for whether the client is active", "colour the priorities", "track each deal's stage".

## Operation

`add_field` with `kind` `yes-no` (a `checkbox`), `choice` (a `single-select`) or `choices` (a `multi-select`), giving `choices` for the last two:

```bash
sovrium op add_field --json '{"entity": "Orders", "name": "Status", "kind": "choice", "choices": ["New", "Paid", "Shipped"]}'
```

A `yes-no` detail added so starts at no, on the records already there too. Asked for the records where a checkbox is "no", `add_page`, `add_summary`, `add_automation` and `set_access` leave out those nobody ever answered, and say so when the checkbox has no `default`.

No operation adds a `status` field, a colour or a label: edit the config below.

## Config

```yaml
- { id: 1, name: is_active, type: checkbox, default: true }
- {
    id: 2,
    name: priority,
    type: single-select,
    options: [{ value: low, color: '#94a3b8' }, { value: high, color: '#ef4444' }],
  }
- { id: 3, name: tags, type: multi-select, options: [design, engineering, sales] }
- id: 4
  name: stage
  type: status # a single-select that boards and view colours pick as the workflow field
  options:
    - Draft # a bare string: stored value and label
    - { value: doing, label: In progress, color: '#f59e0b' }
    - { value: done, label: '$t:stage.done', color: '#10b981' }
```

### `checkbox`

<!-- sovrium:options CheckboxFieldSchema -->

### `single-select`

<!-- sovrium:options SingleSelectFieldSchema -->

### `multi-select`

<!-- sovrium:options MultiSelectFieldSchema -->

### `status`

<!-- sovrium:options StatusFieldSchema -->

## Constraints

- `single-select`, `multi-select` and `status` share one `options` grammar: each option is a bare string or `{ value, label?, color? }`, and the two forms mix in one list.
- `value` is required and stored in the database; values must be unique in the list.
- `label` is the display text, `value` by default. It may be a `$t:` translation key.
- `color` is a `#RRGGBB` hex code painted as the option's chip fill.
- Only `value` is stored: changing a `label` or `color` is safe; renaming a `value` is a migration.
- Refused on every write, the API included: a `single-select` or `status` value outside its options.
- A `checkbox` stores a real boolean.
- A board's columns come from a `single-select` or `status`; `add_page` with `pattern: board` needs one first.

## Prove it live

`sovrium op where_is --json '{"query": "status"}'` answers `found` on Orders, and writing `"Lost"` to it answers `400`.
