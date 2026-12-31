# Structured Template Inputs

> A template that declares `inputs` can take lists and objects as well as text, and put a value in any field: its columns, its data source, its panels, its actions.

Use when the person asks: "reuse the same grid on several pages with different columns", "pass a table and its columns to a template", "one header component with different content per page", "why is my template input refused?".

## Operation

No operation ships for this yet: edit the config below.

## Config

Declare `inputs` on a template; an input can then be the whole value of any field, such as a grid's table and columns:

```yaml
tables:
  - name: invoices
    fields:
      [
        { id: 1, name: number, type: single-line-text },
        { id: 2, name: client, type: single-line-text },
      ]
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
          columns: [{ field: number, label: Number }, { field: client, label: Client }]
```

## Constraints on inputs

- Kinds are `text`, `number`, `boolean` and `json`. `slot` declares a named slot; see **Reusable Components**.
- An optional input left out removes the field it fills, so the component uses its default. A list element that is only that input is dropped.
- Object keys are never substituted. `$$` writes a literal `$`.
- A template without `inputs`, and any `$token` it does not declare, substitute as before.
- A value is placed as if written at that spot, so its `$t:` keys and `$query` tokens resolve with the page's own rules: a `content: 'Period: $query.period'` passed in still falls back to the page's `query` default.
- Values come only from the config file, never from a visitor. Rich text is still sanitised, and a passed data source keeps its permissions.

## Constraints on refusals

- Refused: a required input left out, or a value of the wrong shape. The error names the page, the placement and the input.
- Refused: a `json` input inside a longer string (`'grid-$id'`). Only `text`, `number` and `boolean` may sit inside one.
- Refused: an input named after a binding root (`record`, `parent`, `param`, `query`, `t`, `app`, `user`, `currentUser`, `session`, `window`, `vars`, `design`, `invitation`, `frontmatter`, `collection`, `form`, `response`, `env`), a date token (`today`, `now`, `startOfMonth`, `startOfNextMonth`) or `children` and `slots`. Rename it; `label` is free.
- A `text`, `number` or `boolean` value can be changed in a design tool and imported back. Anything a `json` input draws is refused on import, naming the input, and keeps its configured value.

## Prove it live

`sovrium validate app.yaml` accepts the config; open `/invoices` and the grid labelled Invoices shows the Number and Client columns. Leave out `columns` and validation names the page, the placement and `columns`.
