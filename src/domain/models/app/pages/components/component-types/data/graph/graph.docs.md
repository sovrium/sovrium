# The Graph Drawing

> The `graph` component: nodes laid out in ordered columns or in lanes of chained steps, with the edges between them, so a reader can follow a path.

Use when the person asks: "draw which services depend on which", "show who can reach what", "show each automation's steps in order", "highlight everything this service affects".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: services
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: health, type: single-select, options: [Live, Down] }
      - {
          id: 3,
          name: depends_on,
          type: relationship,
          relatedTable: services,
          relationType: many-to-one,
        }
pages:
  - name: services
    path: /services
    components:
      - type: graph
        label: What depends on what
        legend: true
        dataSource:
          nodes:
            - {
                table: services,
                kind: service,
                labelField: name,
                stateField: health,
                stateMap: { Live: ok, Down: failed },
              }
          edges:
            - { from: services.depends_on, kind: depends }
        columns: # left to right; a node lands in the first column that admits it
          - { kinds: [service], label: Services, sortBy: label, sortDirection: asc }
        selection: { mode: single, reach: downstream }
```

<!-- sovrium:options type:graph depth=3 -->

## Constraints on layout

- `layout: layered`, the default, reads `columns`. Each column needs `kinds`, as your nodes spell them, and a `label` (a `$t:` key reads in the page language). `groupBy` bands a column into groups; `sortBy` with `sortDirection` orders it.
- `layout: lanes` gives each node that starts a chain (an automation, a pipeline, a run) its own row, its steps running to the right. `lanes` and its `stations` each need `kinds` and a `label`; `sortBy` orders the lanes, and the steps follow the edges.
- Refused at boot: both `columns` and `lanes`. A `layered` graph with no `columns` draws its empty state.
- An edge is drawn only when both its ends are, so the columns you pick filter the edges too.
- A table under the drawing lists every node, its kind and what it reaches, for a screen reader. Use a `matrix` for a lookup and a `chart` for a quantity.
- Reference: shadcn/ui Card.

## Constraints on binding and nodes

- `dataSource.system` reads an `endpoint` returning `nodes` and `edges` (`/api/admin/organisation/graph`), as for **The Matrix Grid**. Or list `nodes` and `edges` from your tables, with a matrix's entries plus `groupField`, `stateField` with a `stateMap`, and `flagField`.
- A node's shape shows its kind, and `legend` names each shape. `paused` is dashed, `disabled` is faded, anything else is drawn at rest, including a node with no state (the source could not tell) and a state Sovrium does not know.
- `flag: { field, label }` puts a caution mark on the nodes whose boolean `field` is true, named by `label` in words. A graph read from tables reads its `flagField` as `flag`.
- Design `radius.base: 0` draws square boxes and right-angled edges.

## Constraints on selection

- `selection: { mode: single }` makes each node focusable; selecting one lights what it reaches and dims the rest. `reach` is `downstream` (the default), `upstream` or `both`.
- `publishes: { bindTo, param }` sends the selected node's id on a channel, as a `select` does.
- Without `selection`, the drawing is a still figure. With scripting off, the reader still gets the table of nodes, but cannot select.

## Prove it live

Open `/services` and select a service: the services it depends on stay lit, the rest dim, and a Down service reads as failed.
