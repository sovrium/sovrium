# The Matrix Grid

> The `matrix` component: two sets of graph nodes crossed into a grid whose cells are glyphs.

A `matrix` crosses two sets of graph nodes into a grid of marks: permissions across roles, features across plans, coverage across teams. Use a `table` when each cell is a value to read word by word. Reference: shadcn/ui Table.

```yaml
pages:
  - name: Access
    path: /access
    components:
      - type: matrix
        dataSource:
          system: { endpoint: /api/admin/organisation/graph }
        rows:
          kinds: [table, page, form, bucket, agent-resource]
          groupBy: family
        columns:
          kinds: [role, team, open]
          sortBy: level
          sortDirection: desc
        cell:
          kind: grant
          glyph: quadrant
          opsField: ops
          flag: { field: viaOpenRung, label: granted to everyone }
        label: Who can do what to what
        emptyMessage: No grants declared.
```

The nodes become the rows and columns, and the edges fill the cells. A table under the grid lists every filled cell, for a screen reader. The read runs as the visitor, so each sees only the part of the graph they may read.

## Binding a graph

`dataSource.system` reads an `endpoint` that returns two collections, `nodes` and `edges` by default. `nodesKey` and `edgesKey` rename them, and `query` adds fixed parameters.

To read the graph from your own tables, give `dataSource` a `nodes` and an `edges` list instead. Each node entry names a `table`, the `kind` its rows carry and a `labelField`. An edge entry is a link table (`table`, `fromField`, `toField`) or a relationship field written `from: <table>.<field>`.

```yaml
- type: matrix
  dataSource:
    nodes:
      - { table: teams, kind: team, labelField: name }
      - { table: services, kind: service, labelField: name }
    edges:
      - { table: ownerships, fromField: team, toField: service, opsField: grants }
  rows: { kinds: [service] }
  columns: { kinds: [team] }
  cell: { glyph: ops-label, opsField: ops } # a link table's opsField arrives as ops
```

:::details When a table-backed matrix is refused or unavailable

- Every table and field name is checked when the config is read. A typo is reported as an error.
- A node is identified as `<table>:<row id>`, unless its entry names an `idField` unique across the graph.
- A view whose filters hold an `or` group, `startsWith` or `endsWith` cannot be read here. The matrix shows its unavailable notice. Use a simpler view.

:::

## The two axes

`rows` and `columns` take the same keys. `kinds` admits node kinds onto the axis, all of them when left out. `groupBy` bands the axis into labelled groups, and `sortBy` with `sortDirection` orders it inside each band. These names come from your graph.

A node without the `groupBy` field lands in an unnamed band, and one without the `sortBy` field keeps its place after the sorted ones.

## Filling a cell

`cell.kind` admits one edge kind. `glyph` is `quadrant`, `filled` or `ops-label`. `opsField` names the edge field holding the operation letters. `flag: { field, label }` marks one boolean edge field, and `label` is the word the twin table uses for it.

:::details When a cell is drawn differently

- A cell whose operations the `glyph` cannot express prints its letters, as `ops-label`.
- An edge with no operations is drawn `filled`.
- An intersection with no edge is drawn as an empty cell.
- Without `label` on the matrix, the drawing is hidden from screen readers and the twin table speaks for it.

:::

<!-- sovrium:options type:matrix depth=3 -->
