# Filter Controls on a Page

> Let a select, a search box or a selected row narrow another component, through a channel one `publishes` to and the other listens on with `bindTo`.

Use when the person asks: "add a status filter above the table", "a search box for clients", "clicking a project shows its tasks", "show how many results are left".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: roles
    fields:
      [{ id: 1, name: name, type: single-line-text }, { id: 2, name: tier, type: single-line-text }]
pages:
  - name: roles
    path: /roles
    components:
      - type: select
        props: { id: tier-filter, label: Filter by tier }
        options: [{ value: admin, label: Admin }, { value: member, label: Member }]
        publishes: { bindTo: roles-filter, field: tier, operator: eq } # adds a condition on tier
      - {
          type: search-input,
          props: { aria-label: Search roles },
          publishes: { bindTo: roles-filter, param: q },
        }
      - type: table
        dataSource: { table: roles, bindTo: roles-filter, sharedFilter: {} }
        columns: [{ field: name, label: Name }]
```

## Constraints

- Over a table, `publishes: { bindTo, field, operator }` adds a condition. Over a `system` endpoint, `publishes: { bindTo, param }` sends a key; `param` is required, never guessed.
- Several controls can share one channel, each sending its own key or condition.
- A selected row publishes its id too, so a grid of projects can narrow the grid of their tasks.
- A `kpi` with `kpiAggregate: { function: count }` on the channel shows how many records remain.
- A search box narrows with `publishes: { bindTo, param: q }`. A search term matches only the fields the reader may read, so a word held in a hidden field keeps no row.
- A `list` drawn from `children` follows the channel: the server draws it again in place. A `container` with per-row `children` does not.
- An address a control wrote with `url: true` opens the page already narrowed. An address naming a field no control on the page publishes (`?<channel>.<field>=`) narrows nothing.
- A channel with a publisher and no listener, or a listener and no publisher, prints a warning at startup and in `sovrium validate`. A channel passed through a component's inputs counts.
- Refused at startup: two controls sending the same key to one channel, or a listener reading a key its channel never sends.
- Refused: a `table`'s own `toolbar` or `search`; compose the controls on the page (the library block `block/data-table-toolbar`). No refresh button is needed: a component follows its table for a signed-in reader.
- Refused: `dataSource.targetId` and the `filter` page action.
- An endpoint paged by cursor shows a load-more button, with no total.
- What each control publishes: **Date, Range & Record Controls**.

## Prove it live

Choose Admin in "Filter by tier": the table keeps only admin rows, without a page reload.
