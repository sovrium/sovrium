# Lists

> The `list` component: a vertical run of records drawn from a per-record template, with Load More paging.

A `list` draws one row per record from a template. `dataSource` decides what is read and how much. `listDisplay` decides how it looks. Reference: shadcn/ui Item.

```yaml
tables:
  - name: articles
    fields:
      - { name: title, type: single-line-text }
      - { name: published_at, type: datetime }
pages:
  - name: Articles
    path: /articles
    components:
      - type: list
        dataSource:
          table: articles
          sort: [{ field: published_at, direction: desc }]
          limit: 20 # one page; Load More appends the next 20
        listDisplay:
          itemTemplate:
            title: '$record.title'
            metadata: [{ field: published_at, format: relative-date }]
          loadMore: button
```

`itemTemplate` takes `title`, `subtitle`, `image`, `badge` and `metadata`. A `metadata` entry takes the formats a table column takes, in the page language. A `user` field prints the account's name.

:::details Metadata formats that surprise

- A `currency` entry on a plain number field reads in `options.currency`, else US dollars. A `currency` field keeps its own code.
- A `format` word the list does not know leaves the value as stored.

:::

## Clicking a row

`onRowClick` takes `{ action: openSheet, component }`, `{ type: navigate, path }`, or `{ type: fill, target, field, value }`, which writes a value of the row into a form control on the page.

```yaml
- type: list
  dataSource: { table: scripts }
  listDisplay: { itemTemplate: { title: $record.name } }
  onRowClick: { type: fill, target: composer, field: body, value: $record.content } # into the message box
```

## Empty lists

`listDisplay.emptyMessage` speaks when no record matches. `hideWhenEmpty: true` draws nothing instead, so a filtered list becomes a notice that shows only while its condition holds.

```yaml
- type: list
  dataSource:
    table: integrations
    filter:
      - { field: provider, operator: eq, value: pennylane }
      - { field: status, operator: eq, value: not-linked }
  listDisplay:
    hideWhenEmpty: true
    itemTemplate: { title: $record.label }
```

## Groups

Bound to a view with a `groupBy`, a list draws a header per group, with its count. A list has no `groupBy` of its own. Only the view's first grouping level is drawn, and `collapsed: true` on the view starts every group closed.

```yaml
tables:
  - name: lessons
    fields:
      - { name: title, type: single-line-text }
      - { name: section, type: single-line-text }
    views:
      - id: by_section
        name: By section
        groupBy: { field: section, direction: asc }
pages:
  - name: Course
    path: /course
    components:
      - type: list
        dataSource: { table: lessons, view: by_section }
        listDisplay: { itemTemplate: { title: $record.title } }
```

A list drawn from `children` may hold another list in each row, such as each team's members. Its `filter` can read the outer row: `value: $record.id`.

## The reader's account lists

`dataSource: { auth: sessions }` lists the reader's own signed-in sessions. `passkeys`, `apiKeys`, `members` and `invitations` work the same way. Each session row carries `data-session-current`, so the current device can be styled apart.

```yaml
- type: list
  props: { aria-label: Your sessions }
  dataSource: { auth: sessions }
```

`members` and `invitations` are drawn only for a reader allowed to administer accounts.

## Paging

`dataSource.limit` sets the page size. `loadMore: button` adds a **Load More** button, and `loadMore: infinite` loads the next page as the reader scrolls. `maxItems` caps how many rows are drawn, not how many are read.

:::details When Load More does not appear

- On a `dataSource.system` binding, the button needs `totalKey` and an endpoint that answers a number there.
- A list at its `maxItems` cap hides the button. To read fewer records, lower `dataSource.limit`.
- `sovrium.list.loadMore` renames the button.

:::

## Row layout

`itemLayout: stacked` gives the title the row's full width and puts the details below it, for a narrow column. `inline`, the default, keeps one line. `classes.parts` styles the `list`, `item`, `title`, `subtitle` and `meta` parts.

```yaml
- type: list
  dataSource: { table: tasks }
  listDisplay:
    itemLayout: stacked
    itemTemplate:
      title: $record.title
      metadata: [{ field: due_date, className: 'font-medium text-error' }] # one detail apart
```

## A record's body, as a feed

`itemTemplate.body: $record.<field>` draws that field whole under each row, as a feed does. A `rich-text` field keeps its formatting, and a `long-text` field keeps its line breaks.

:::details Body limits

- A body over 16,384 characters is cut near its 1,000th character, followed by `…`. Open the record for the whole value.
- A body naming a field the table does not declare is refused when the config is read.
- Headings in a body drop two levels, so an `h1` reads as an `h3`.
- A reader who may not read the field gets the list without bodies. Any other item-template entry printing a field she may not read is left out of her rows, as a grid leaves out the column.
- A list over a table she may not read is left out of her page.

:::

:::details Keys that do nothing

- `highlight` and `divider` validate and have no effect. Remove them.

:::

<!-- sovrium:options type:list depth=3 -->

## Related reading

- **A Reader's Own Rows in a List**: each reader's own row on every item, and a to-do list.
