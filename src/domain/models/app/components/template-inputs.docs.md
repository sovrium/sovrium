# Structured Template Inputs

> A template that declares `inputs` can take lists and objects as well as text, and put a value in any field: its columns, its data source, its panels, its actions.

Declare `inputs` on a template to pass it lists and objects as well as text. An input can then be the whole value of any field, such as a grid's table and columns.

```yaml
tables:
  - id: 1
    name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: client, type: single-line-text }

components:
  - name: app-grid
    type: table
    rowActions: { display: menu } # shared by every placement
    inputs:
      label: { kind: text, required: true }
      dataSource: { kind: json, required: true }
      columns: { kind: json, required: true }
      emptyMessage: { kind: text }
    props: { aria-label: $label }
    dataSource: $dataSource
    columns: $columns
    emptyMessage: $emptyMessage

pages:
  - name: invoices
    path: /invoices
    components:
      - component: app-grid
        vars:
          label: Invoices
          dataSource: { table: invoices }
          columns:
            - { field: number, label: Number }
            - { field: client, label: Client }
```

## The rules

- Kinds are `text`, `number`, `boolean` and `json`. `slot` declares a named slot; see **Reusable Components**.
- An optional input left out removes the field it fills, so the component uses its default. A list element that is only that input is dropped.
- Object keys are never substituted.
- `$$` writes a literal `$`.
- A template without `inputs`, and any `$token` it does not declare, substitute as before.

:::details When an input is refused

- A required input left out, or a value of the wrong shape. The error names the page, the placement and the input.
- A `json` input inside a longer string (`'grid-$id'`). Only `text`, `number` and `boolean` may sit inside one.
- An input named after a binding root (`record`, `parent`, `param`, `query`, `t`, `app`, `user`, `currentUser`, `session`, `window`, `vars`, `design`, `invitation`, `frontmatter`, `collection`, `form`, `response`, `env`), a date token (`today`, `now`, `startOfMonth`, `startOfNextMonth`) or `children` and `slots`. Rename it; `label` is free.

:::

## Tokens inside a value

A value is placed as if written at that spot, so its `$t:` keys and `$query` tokens resolve with the page's own rules. Here `$query.period` still falls back to the page's default:

```yaml
pages:
  - name: invoices
    path: /invoices
    query:
      period: { default: 7d, enum: [7d, 30d] }
    components:
      - component: grid-header # writes `children: $header`
        vars:
          header:
            - { type: text, element: h1, content: '$t:invoices.title' }
            - { type: text, element: p, content: 'Period: $query.period' }
```

Values come only from the config file, never from a visitor. Rich text is still sanitised, and a passed data source keeps its permissions.

:::details When a design-tool edit is refused

A `text`, `number` or `boolean` value can be changed in a design tool and imported back. Anything a `json` input draws is refused on import, naming the input, and keeps its configured value.

:::
