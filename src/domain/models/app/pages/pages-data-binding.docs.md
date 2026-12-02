# Data Binding

> Bind a page or component to a table with `dataSource`: filters, sorts, modes, pagination, route binding, and the publisher/subscriber channel two components share.

`dataSource` binds a page or a component to a table. Its records reach every descendant as `$record.<field>` (see **Page References**).

```yaml
name: my-app
tables:
  - name: tasks
    fields:
      - { name: title, type: single-line-text }
      - { name: status, type: single-select, options: [open, archived] }
      - { name: created_at, type: created-at }
pages:
  - name: Tasks
    path: /tasks
    components:
      - type: table
        dataSource:
          table: tasks
          filter:
            - { field: status, operator: neq, value: archived }
          sort:
            - { field: created_at, direction: desc }
          pagination: { pageSize: 25, style: numbered }
```

Bind to a platform endpoint instead with `dataSource.system`, or by name through **System Sources**. A read across several tables is a read model, bound by name with `dataSource: { readModel, params }` (see **Read Models**). One record, search mode and what each visitor may see are in **Single Records, Search & Permissions**.

## Filter operators

Conditions combine with AND. For OR, declare a view on the table, or use two components. A value may be a relative date such as `$today+14d` (see **Relative Dates**).

| Operator                    | Matches                                                                       |
| --------------------------- | ----------------------------------------------------------------------------- |
| `eq` / `neq`                | Equal, not equal; with a list, any of its values                              |
| `gt` / `gte` / `lt` / `lte` | Greater or less than, or equal                                                |
| `contains` / `startsWith`   | Text containing or starting with the value, ignoring case                     |
| `in`                        | One of an array, such as a `$currentUser` list                                |
| `between`                   | `[low, high]`, both ends included                                             |
| `isEmpty` / `isNotEmpty`    | No value (null, empty text, empty list or object), or a value; no `value` key |

On a relationship, `eq` and `in` match the linked record's id, and `contains` its display value.

:::details When a condition matches nothing

- A `$record.<field>` or `$param.<name>` that resolves to nothing matches no record.
- A value the column cannot hold (a word against a number, a date or a relationship, `contains` on a number) matches nothing. In an `in` list, only those values are dropped.
- `neq` with a list also leaves out records with no value. `value: ''` compares with the empty text.

:::

## Sharing a channel between components

A control `publishes` to a channel; a data component listens with `bindTo` and `sharedFilter: {}`. Several controls can share one channel, each sending its own `param`.

```yaml
name: my-app
pages:
  - name: Roles
    path: /roles
    components:
      - type: select
        props: { id: tier-filter, label: Filter by tier }
        options: [{ value: admin, label: Admin }, { value: member, label: Member }]
        publishes: { bindTo: roles-filter, param: tier } # param is required, never guessed
      - type: select
        props: { id: state-filter, label: Filter by state }
        options: [{ value: active, label: Active }, { value: archived, label: Archived }]
        publishes: { bindTo: roles-filter, param: state }
      - type: table
        dataSource:
          system:
            endpoint: /api/admin/roles
            rowsKey: roles
            bindTo: roles-filter
            sharedFilter: {}
        columns: [{ field: name, label: Name }]
```

Over a table, `publishes: { bindTo, field, operator }` adds a condition instead. A selected row publishes its id too, so a grid of projects can narrow the grid of their tasks. A `kpi` with `kpiAggregate: { function: count }` on the channel shows how many records remain. **Date, Range & Record Controls** lists what each control publishes.

:::details When a channel or a control is refused

- Two controls sending the same key to one channel, or a listener reading a key its channel never sends, are refused at startup.
- A data component draws no controls of its own. A `table`'s `toolbar` or `search` is refused: compose the controls on the page (the library block `block/data-table-toolbar`). No refresh button is needed: a component follows its table for a signed-in reader.
- `dataSource.targetId` and the `filter` page action are refused. A search box narrows with `publishes: { bindTo, param: q }`. A search term matches only the fields the reader may read, so a word held in a hidden field keeps no row. An address naming a field no control on the page publishes (`?<channel>.<field>=`) narrows nothing. An endpoint paged by cursor shows a load-more button, with no total.

:::

## Binding to the route

A `:segment` in the path reaches the binding. `param` fills an endpoint's placeholder; `$param.<name>` fills a filter value, or any string on the page:

```yaml
name: my-app
pages:
  - name: browse
    path: /items/:group
    components:
      - type: list
        dataSource:
          system:
            endpoint: /api/tables/:group/records # param fills :group
            param: group
            rowsKey: records
        listDisplay:
          itemTemplate: { title: $record.name }
  - name: bucket-files
    path: /buckets/:bucket
    meta: { title: 'Files of $param.bucket' }
    components:
      - type: file-upload
        uploadAction: /api/admin/buckets/$param.bucket/files
```

It resolves on the server. A value filled into an endpoint, from the route, the query or a record, is always one value, and it prints as text, even inside HTML. `$currentUser.*` in a filter resolves the same way, from the session.

`dataSource.table: $param.table` makes one page a records explorer over every table. Pair it with `columnsFrom: table`:

```yaml
name: my-app
pages:
  - name: records
    path: /records/:table
    components:
      - type: table
        dataSource: { table: $param.table } # a name matching no table answers 404
        columnsFrom: table # one column per field the reader may read
        props: { aria-label: 'Records $param.table' } # announced with the table's plural label
```

:::details When a route binding is refused

- A `$param.<name>` the page's `path` does not declare is refused at startup, naming the reference and the path.
- A route or query value that begins an address (a link's `href`, an image's `src` or `srcset`, a form's `action`, in HTML content or in a component) is written only when it is a web address or a path on this site. Otherwise the address is left empty. Write the scheme yourself when you need another one: `href: mailto:$param.contact`. A filled value lands only in text and attribute values. Inside a `<script>` or `<style>`, a `style` or `on…` attribute, `srcdoc`, or a tag or attribute name, it is written empty: pass it through a data attribute instead.
- A `$currentUser` reference in a spelling the engine does not resolve is refused by `sovrium validate`. A visitor who is not signed in gets 401.
- `columnsFrom` with `columns`, or without `dataSource.table`, is refused at startup. A shared **System Sources** entry cannot use `$param`, and `$query.*` does not reach a page's title.

:::

## Reading through a view

`dataSource.view` reads through one of the table's views: its filters, sorts, grouping and fields apply. The component keeps only how it draws: columns, a board's groups, a chart's axes.

```yaml
name: campaign-portal
tables:
  - id: 1
    name: campaigns
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: deadline, type: date }
      - { id: 3, name: owner_email, type: email }
    permissions:
      read: [admin, member]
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
        dataSource:
          table: campaigns
          view: open_campaigns
        columns:
          - { field: name, label: Campaign }
          - { field: deadline, label: Deadline }
```

:::details When a view binding is refused, or holds back

- `filter`, `sort` or `fields` beside `view` is refused at load, naming the view. Put them on the view.
- `view` on a form, beside a `system` source, or naming an undeclared view stops the config from loading.
- Export is off on a view: it reads the table. Bind to the table with a `filter` when you need one.
- The view decides on every road: a list drawn from `children`, a list or a page in `mode: single`, a filter bar's channel. A row it leaves out is never drawn, even for a reader the table admits, and in `mode: single` it answers 404. A view that is not public needs a signed-in reader it admits; anyone else sees none of its records. A board, calendar, gallery, chart, KPI or list in `mode: single` it does not admit leaves the page, and a page whose own `dataSource` names it answers 404.

:::

## Pagination

`pagination.pageSize` is required with the block; `style` is `numbered` (the default), `loadMore` or `infinite`. Without `pagination` or `limit`, a list shows at most 1,000 rows, and a list inside another list's rows at most 100 per row. When the reader may read more, the list ends with a line saying how many it shows of how many she may read. Bound to a view, a list without `pagination` shows its first 100 rows.

A `container` bound to a table with per-row `children` draws one copy per row, on the server. `dataSource.limit` caps it. Without it, the container draws at most 1,000 rows. It does not follow a channel. A `list` drawn from `children` does: the server draws it again under the channel's search term and conditions, in place. An address a control wrote with `url: true` opens it already narrowed.

## Configuration

<!-- sovrium:options DataSourceSchema depth=2 -->

## Related reading

- **Page References**: `$record`, `$vars`, `$currentUser`, `$session`, `$invitation`, and the page inputs `query` and `window`.
- **Single Records, Search & Permissions**: `mode: single`, `mode: search`, and what each visitor sees.
- **System Sources**: binding to platform endpoints by name.
- **Table Views**: saved filters and sorts.
