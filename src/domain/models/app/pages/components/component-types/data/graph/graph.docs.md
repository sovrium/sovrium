# The Graph Drawing

> The `graph` component: nodes laid out in ordered columns or in lanes of chained steps, with the edges running between them.

A `graph` draws nodes and the edges between them, so a reader can follow a path. It reads the graph a `matrix` reads. Use a matrix for a lookup and a `chart` for a quantity. Reference: shadcn/ui Card.

```yaml
- type: graph
  dataSource:
    system: { endpoint: /api/admin/organisation/graph }
  columns: # left to right; a node lands in the first column that admits it
    - { kinds: [person, agent], label: Principals }
    - { kinds: [role, team], label: Access, sortBy: label, sortDirection: asc }
    - { kinds: [table, page], label: Resources }
  label: Who reaches what
  legend: true
```

An edge is drawn only when both its ends are, so the columns you pick filter the edges too. A table under the drawing lists every node, its kind and what it reaches, for a screen reader.

## Columns

`layout: layered`, the default, reads `columns`. Each column needs `kinds`, as your endpoint spells them, and a `label`. `groupBy` bands a column into groups, and `sortBy` with `sortDirection` orders it. A label may be a `$t:` key, read in the page language.

## Lanes

`layout: lanes` gives each node that starts a chain (an automation, a pipeline, a run) its own row, with its steps running to the right. `lanes` and its `stations` each need `kinds` and a `label`. `sortBy` orders the lanes. The steps follow the edges, so they take no sort.

```yaml
- type: graph
  dataSource:
    system: { endpoint: /api/admin/organisation/graph }
  layout: lanes
  lanes:
    kinds: [automation]
    label: Mechanism
    sortBy: label
    stations:
      kinds: [step]
      label: Steps, in order
  selection: { mode: single, reach: downstream }
  label: What each automation does, in order
```

:::details When a layout is refused or empty

- Declaring both `columns` and `lanes` is refused at boot. Keep the one your `layout` reads.
- A `layered` graph with no `columns` draws its empty state.

:::

## Binding a graph

`dataSource.system` reads an `endpoint` returning `nodes` and `edges`, as for **The Matrix Grid**. Or list `nodes` and `edges` from your own tables, with the same entries a matrix takes. A node entry can add `groupField`, `stateField` with a `stateMap`, and `flagField`.

```yaml
- type: graph
  dataSource:
    nodes:
      - table: services
        kind: service
        labelField: name
        stateField: health
        stateMap: { Live: ok, Down: failed }
    edges:
      - { from: services.depends_on, kind: depends } # a task-to-task link works too
  columns:
    - { kinds: [service], label: Services }
```

## How a node is drawn

A node's shape shows its kind, and `legend` names each shape. Its weight shows its state: `paused` is dashed, `disabled` is faded, and anything else is drawn at rest.

`flag: { field, label }` puts a caution mark on the nodes whose boolean `field` is true, named by `label` in words. A graph read from tables reads its `flagField` as `flag`.

:::details Node states that surprise

- A node with no state is drawn at rest. That means the endpoint could not tell, not that the node is running.
- A state Sovrium does not know is also drawn at rest.

:::

## Selecting a node

`selection: { mode: single }` makes each node focusable. Selecting one lights what it reaches and dims the rest. `reach` is `downstream` (the default), `upstream` or `both`. `publishes: { bindTo, param }` sends the selected node's id on a channel, as a `select` does.

Without `selection`, the drawing is a still figure. With scripting off, the reader still gets the table of nodes, but cannot select.

<!-- sovrium:options type:graph depth=3 -->
