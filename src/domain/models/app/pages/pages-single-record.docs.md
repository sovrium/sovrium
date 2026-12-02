# Single Records, Search & Permissions

> Bind one record with `mode: single`, search as the visitor types with `mode: search`, show attachment files, and what each visitor sees.

`mode: single` binds one record, read from the route parameter named by `param`. `$record.<field>` then fills the page's text, `meta.title` and breadcrumb labels.

```yaml
name: my-app
tables:
  - name: projects
    fields:
      - { name: name, type: single-line-text }
      - { name: brief, type: long-text }
pages:
  - name: project
    path: /projects/:id
    dataSource: { table: projects, mode: single, param: id }
    meta: { title: $record.name }
    components:
      - { type: text, element: h1, content: $record.name }
      - { type: text, content: 'Created $record.createdAt' } # .raw prints the ISO instant
```

A `filter` narrows which record binds: with a `param`, the record shows only when the filter admits it. Without a `param`, the first record the visitor may read that matches.

## Components and forms on a record page

A component with its own `dataSource` reads its own record. The page's record still fills that binding, as in `filter: [{ field: invoice, value: $record.id }]`. Every other component reads the page's record.

The same holds in a list's row template: an edit form with `dataSource: { table, mode: single, filter: [{ field: id, operator: eq, value: $record.id }] }` shows and saves the row it sits in. A row its reader may not change is never changed through it.

```yaml
- type: form
  dataSource: { table: projects } # same table, no mode: opens with the page's record, saves it
- type: list
  dataSource:
    table: tasks
    filter: [{ field: id, operator: in, value: $record.tasks }] # the linked records she may read
```

In an app with `auth`, a signed-in reader gets a favourites star beside the record, and opening it adds it to her recent items.

## Search as you type

`mode: search` filters across `searchFields` as the visitor types. It draws its own search box, wherever it is placed.

```yaml
name: my-app
tables:
  - name: articles
    fields:
      - { name: title, type: single-line-text }
      - { name: summary, type: long-text }
pages:
  - name: Articles
    path: /articles
    components:
      - type: list
        dataSource:
          table: articles
          mode: search
          searchFields: [title, summary]
          limit: 20
```

Up to 100 rows, the browser searches them. Past that, each query goes to the database, by word over a `fullTextSearch` field. **Search Overview** has the details.

## Attachment files on a page

On a record page or in a row template, `$record.<attachment>` is the file's address, ready for an `image` `src` or a link `href`. A private bucket gets a link signed for one hour.

```yaml
- type: image
  props: { src: $record.photo, alt: '$record.photo.name' } # also .key, .url, .size, .mimeType
```

A `multiple-attachments` column answers for its first file. `.raw` prints the stored value.

:::details When an attachment token is warned about

`sovrium validate` warns on a bare token inside a files address (`/files/$record.photo`). Write `$record.photo.key` there.

:::

## What each visitor sees

A page reads rows exactly as the records API lists them for its visitor: only the rows the row-level rule shows her, and no field she may not read. Pagers count those rows.

:::details When a record or component is left out

- A record the visitor may not read, or one in the trash, answers 404 as one that does not exist. A list, a search and a pager leave it out.
- A form fills and saves only the fields the visitor may read. A field she may not read is never printed, and saving leaves it as it was.
- In an app with `auth`, a visitor who is not signed in reads a table only when its `permissions.read` is `all`. A table with no `permissions` block shows her nothing.
- Over a table she may not read, a component bound to it is left out of her page: a `kanban`, `event-calendar`, `gallery`, `carousel`, `chart`, `timeline`, `map`, `tree`, `list`, `progress`, `record-picker`, `message-scroller`, record `sheet`, and a `form` that edits one of its records. This holds wherever it sits: in a slot, a row, a specimen or a card.
- The components that keep a shape show nothing of that table. A grid renders empty without columns, and a `kpi` keeps its label with a neutral value. A section bound to it draws no row, and a `select`, `native-select` or `combobox` offers no option. A `record-field` or an `avatar` shows its empty state. A `matrix` or a `graph` draws only the nodes of tables she may read.
- A create `form` with no `fields` offers inputs only for the fields she may write.
- A list sorted or filtered on a count over links she partly reads orders as her records list does.
- A single binding with no `param` answers 404 only when she may read no record of the table.

:::

## Related reading

- **Data Binding**: filters, channels, route binding, views and pagination.
- **Routing & Paths**: record detail routes and what they answer.
- **Table Permissions**: row-level and field-level rules.
