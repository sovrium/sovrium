# Upgrade to 0.39: search, filters and toolbars

> Sovrium 0.39 stops a data component from drawing its own search, filters or export: compose them on the page.

Use when the person asks: "toolbar is refused on my table since 0.39", "how do I add a search box to my grid now?", "search is refused on my kanban".

## Operation

No operation ships for this yet: edit the config below.

```yaml
tables:
  - { name: clients, fields: [{ id: 1, name: name, type: single-line-text }] }
pages:
  - name: clients
    path: /clients
    components:
      - { type: search-input, publishes: { bindTo: clients-list, param: q } }
      - { type: table, dataSource: { table: clients, bindTo: clients-list, sharedFilter: {} } }
```

## Upgrading from 0.38 to 0.39: toolbars and search

| Removed                                                                                                                                                | Replace with                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toolbar` on a `table` (with its `search`, `filters`, `sort`, `facets`, `export` and `refresh`)                                                        | The library block `block/data-table-toolbar` above the grid, with `dataSource.bindTo` and `sharedFilter: {}` on the grid; a grid needs no refresh button: it follows its table for a signed-in reader |
| `search` on a `table`, `kanban`, `gallery`, `carousel`, `list`, `event-calendar`, `timeline`, `chart`, `kpi`, `form`, `container`, `graph` or `matrix` | A `search-input` with `publishes: { bindTo, param: q }` on the page, or the library block `block/data-table-toolbar`; the component listens with `dataSource.bindTo` and `sharedFilter: {}`           |

## Upgrading from 0.38 to 0.39: filter targets

| Removed                                                          | Replace with                                                                                                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scope: subscribers` on a `search-input`                         | `publishes: { bindTo: <channel>, param: q }` on the box instead of `scope`, with `dataSource.bindTo: <channel>` and `sharedFilter: {}` on the data components |
| `dataSource.targetId`                                            | The `publishes` of the control that narrows the component, `{ bindTo, field, operator }`, with `dataSource.bindTo` and `sharedFilter: {}` on the component    |
| `action: { type: filter, targetDataSource }` on a page component | The `publishes` of the control that narrows the component, `{ bindTo, field, operator }`, with `dataSource.bindTo` and `sharedFilter: {}` on the component    |

## Upgrading from 0.38 to 0.39: what else to change

- Creates, updates and deletes share a budget of 120 writes per window. Raise `RATE_LIMIT_WRITES` or use the batch endpoints.
- A `user` field with `allowMultiple` becomes a list at first start. A client reads and writes an array.
- A stylesheet built by 0.38 is ignored. Run `sovrium build` with the new version.
- The console's pages moved to new addresses, and the old ones redirect. `/_admin/design-system/ui-kit` answers `404`: `sovrium docs components` prints that catalogue.
- An invitation sent from the console starts on the `viewer` role.

## Prove it live

Open `/clients` and type in the search box: the grid narrows to the matching rows.
