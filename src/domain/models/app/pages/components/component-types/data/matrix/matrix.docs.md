# The Matrix Grid

> The `matrix` component: two sets of graph nodes crossed into a grid whose cells are marks, with a table twin for screen readers.

Use when the person asks: "a grid of which team owns which service", "show who can do what to what", "features across plans as a checkmark grid", "coverage of each team at a glance".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: teams
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: services
    fields: [{ id: 1, name: name, type: single-line-text }]
  - name: ownerships
    fields:
      - { id: 1, name: team, type: relationship, relatedTable: teams, relationType: many-to-one }
      - {
          id: 2,
          name: service,
          type: relationship,
          relatedTable: services,
          relationType: many-to-one,
        }
      - { id: 3, name: grants, type: multi-select, options: [Reads, Writes, Deletes] }
pages:
  - name: ownership
    path: /ownership
    components:
      - type: matrix
        label: Which team owns which service
        emptyMessage: No ownership declared.
        dataSource:
          nodes:
            - { table: teams, kind: team, labelField: name }
            - { table: services, kind: service, labelField: name }
          edges:
            - { table: ownerships, fromField: team, toField: service, opsField: grants }
        rows: { kinds: [service] }
        columns: { kinds: [team], sortBy: label, sortDirection: asc }
        cell: { glyph: ops-label, opsField: ops } # a link table's opsField arrives as ops
```

<!-- sovrium:options type:matrix depth=3 -->

## Constraints on binding

- Nodes become the rows and columns, edges fill the cells. Use a `table` when each cell is a value to read word by word.
- `dataSource.system` reads an `endpoint` returning two collections, `nodes` and `edges` by default (`/api/admin/organisation/graph`); `nodesKey` and `edgesKey` rename them, `query` adds fixed parameters. The read runs as the visitor, so each sees only the part of the graph they may read. That endpoint's kinds include `table`, `page`, `form`, `bucket`, `agent-resource`, `role`, `team` and `open`, grouped by `family` and sorted by `level`.
- From your tables, a node entry names a `table`, its `kind` and a `labelField`. An edge entry is a link table (`table`, `fromField`, `toField`) or a relationship written `from: <table>.<field>`.
- Every table and field name is checked when the config is read: a typo is reported as an error.
- A node is identified as `<table>:<row id>`, unless its entry names an `idField` unique across the graph.
- A multi-select `opsField` reads as a list joined in the page language: "Reads, Writes and Deletes" in English, "Reads et Writes" in French. Any other field prints as written.
- A view whose filters hold an `or` group, `startsWith` or `endsWith` cannot be read here: the matrix shows its unavailable notice. Use a simpler view.
- Reference: shadcn/ui Table.

## Constraints on axes and cells

- `rows` and `columns` take `kinds` (all kinds when left out), `groupBy` to band the axis, and `sortBy` with `sortDirection` inside each band. A node without the `groupBy` field lands in an unnamed band; one without the `sortBy` field keeps its place after the sorted ones.
- `cell.kind` admits one edge kind. `glyph` is `quadrant`, `filled` or `ops-label`; `opsField` holds the operation letters; `flag: { field, label }` marks one boolean edge field, named by `label` in the twin table.
- A cell whose operations the `glyph` cannot express prints its letters. An edge with no operations is drawn `filled`; an intersection with no edge is an empty cell.
- Without `label` on the matrix, the drawing is hidden from screen readers and the twin table speaks for it.

## Prove it live

Open `/ownership`: one row per service, one column per team, each owned cell reading its grants, and the table under it lists every filled cell.
