# Reading Through a View

> Draw a component from one of the table's saved views with `dataSource.view`, so its filters, sorts, grouping and fields apply.

Use when the person asks: "show visitors only the open campaigns", "reuse my Overdue view on the dashboard", "the public page should not show the owner's email", "show either this or that status".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - id: 1
    name: campaigns
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: deadline, type: date }
      - { id: 3, name: owner_email, type: email }
    permissions: { read: [admin, member] }
    views:
      - id: open_campaigns
        name: Open campaigns
        fields: [name, deadline]
        permissions: { public: true } # visitors see these rows and fields, nothing more
pages:
  - name: campaigns
    path: /campaigns
    components:
      - type: table
        dataSource: { table: campaigns, view: open_campaigns }
        columns: [{ field: name, label: Campaign }, { field: deadline, label: Deadline }]
```

## Constraints

- The view decides the rows and fields; the component keeps only how it draws: columns, a board's groups, a chart's axes.
- In an app with sign-in, a column on a field a reader may not read (`permissions.fields` on the table) is left out for her, even when the component declares it. A KPI, a chart or a row action with a condition on such a field is not drawn for her.
- A reader let in by the view alone gets components built from the view's `fields`, at any depth of the page: a column, a colour, a total or a part shown under a condition on any other field is not drawn for her, and a map, tree, calendar or chart placed by one leaves the page. Someone who reads the table keeps them, under her own field rules.
- Refused at load, naming the view: `filter`, `sort` or `fields` beside `view`. Put them on the view.
- Refused: `view` on a form, beside a `system` source, or naming an undeclared view.
- Export is off on a view, which reads the table: bind to the table with a `filter` when an export is needed.
- The view decides on every road: a list drawn from `children`, `mode: single`, a filter bar's channel. A row it leaves out is never drawn, even for a reader the table admits; in `mode: single` it answers `404`.
- A view that is not public needs a signed-in reader it admits; anyone else sees none of its records.
- For a reader the view does not admit, even one who reads the table, a grid is an empty frame, a KPI keeps its label alone and any other component leaves the page. A page whose own `dataSource` names the view answers `404`.
- Bound to a view, a list without `pagination` shows its first 100 rows.

## Prove it live

Signed out, `/campaigns` shows the open campaigns with Campaign and Deadline columns and no owner email.
