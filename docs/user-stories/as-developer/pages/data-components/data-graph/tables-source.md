# Graph Read From Tables

> **Feature Area**: Pages - Data Components
> **Schema**: `src/domain/models/app/pages/components/graph-tables-source.ts`
> **E2E Specs**: `specs/pages/data-components/data-graph/tables-source.spec.ts`
> **Status**: `[x]` Complete (DEC-622)

---

## Overview

The `nodes` and `edges` lists of the tables arm name which tables are nodes (each with a kind and a label field) and where edges come from. A relationship to its own table draws edges between nodes of one kind.

---

## US-PAGES-DATA-COMPONENTS-DATA-GRAPH-TABLES-SOURCE: Graph Read From Tables

**As a** developer whose graph lives in the app tables,
**I want to** draw a graph whose nodes are the rows of tables or views and whose edges are link-table rows or relationship fields,
**so that** a service map or a dependency chart needs no custom endpoint.

### Configuration

```yaml
pages:
  - name: service-map
    path: /service-map
    components:
      - type: graph
        dataSource:
          nodes:
            - { table: teams, view: active-teams, kind: team, labelField: name }
            - { table: services, kind: service, labelField: name, groupField: tier }
          edges:
            - { table: ownerships, fromField: team, toField: service, kind: owns }
            - { from: services.depends_on, kind: depends }
        layout: layered
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                  | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-GRAPH-TABLES-001 | Draw the rows of two tables as nodes of their kinds in the declared columns                                                                | ✅     |
| APP-PAGES-GRAPH-TABLES-002 | Draw only the rows a view keeps as nodes, and no edge to a node the view hides                                                             | ✅     |
| APP-PAGES-GRAPH-TABLES-003 | Draw an edge for every link of a self relationship and every row of a link table                                                           | ✅     |
| APP-PAGES-GRAPH-TABLES-004 | Refuse at startup a node table the app does not declare                                                                                    | ✅     |
| APP-PAGES-GRAPH-TABLES-005 | Mark exactly the nodes whose `flagField` holds true, in the caution mark                                                                   | ✅     |
| APP-PAGES-GRAPH-TABLES-006 | Name the mark in words: the marked node's twin row and its `title` carry `label`                                                           | ✅     |
| APP-PAGES-GRAPH-TABLES-007 | Refuse at startup a `flagField` the node table does not declare                                                                            | ✅     |
| APP-PAGES-GRAPH-TABLES-008 | Draw, from a node entry read through a view whose filter names the reader, that reader's rows only, and none for a visitor with no account | ✅     |

### Marking nodes (`-005` … `-007`)

A reader of a service map wants to see at a glance which services need a look — the deprecated ones, the ones without an owner. A node entry may name a boolean `flagField`; its value reaches the node as `flag`, exactly as a link-table edge's `flagField` reaches a matrix cell. The graph's own `flag: { field, label }` then marks every node whose field is true with one caution mark, and names the mark in words: the node's row in the accessible twin says `label`, and the drawn node carries it as its `title`. Both keys of `flag` are required — a mark nobody can name is a mark a screen-reader user cannot read.

```yaml
- type: graph
  dataSource:
    nodes:
      - { table: services, kind: service, labelField: name, flagField: deprecated }
  flag: { field: flag, label: Deprecated }
```

The mark is a second channel beside `state`, never an overload of it: a paused service and a deprecated one must stay distinguishable. It carries no severity — one caution mark answers "which of these needs a look". A graph bound to an endpoint uses the same `flag` key on whatever boolean field its nodes carry; the operator console's Organisation lenses read `inFinding` this way.

The specs read the mark's attribute, the twin row's words and the node's `title`, never the colour: what the caution ink looks like is the design's, and a pixel assertion would pin a shade rather than the fact that a node is marked.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/graph-tables-source.ts`
- **E2E Spec**: `specs/pages/data-components/data-graph/tables-source.spec.ts`

## Regression Tests

| Spec ID                               | Workflow                                                                 | Status |
| ------------------------------------- | ------------------------------------------------------------------------ | ------ |
| `APP-PAGES-GRAPH-TABLES-REGRESSION`   | An engineer reads who owns and depends on what from the app’s own tables | `[x]`  |
| `APP-PAGES-GRAPH-TABLES-REGRESSION-2` | An engineer finds the deprecated services marked, and named in words     | `[ ]`  |

---

## Coverage Summary

| User Story                                        | Title                  | Spec Count       | Status   |
| ------------------------------------------------- | ---------------------- | ---------------- | -------- |
| US-PAGES-DATA-COMPONENTS-DATA-GRAPH-TABLES-SOURCE | Graph Read From Tables | 8 + 2 regression | Complete |
