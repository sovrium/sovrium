# Single Records, Search & Permissions

> Bind one record to a page with `mode: single`, edit it in place, list its linked records and show its attachment files.

Use when the person asks: "a page for each project with its brief", "edit the project from its page", "show the tasks of this project", "show the client's photo on its page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields: [{ id: 1, name: title, type: single-line-text }]
  - name: projects
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: photo, type: single-attachment }
      - { id: 3, name: tasks, type: relationship, relatedTable: tasks, relationType: many-to-many }
pages:
  - name: project
    path: /projects/:id
    dataSource: { table: projects, mode: single, param: id }
    meta: { title: $record.name }
    components:
      - { type: text, element: h1, content: $record.name }
      - { type: image, props: { src: $record.photo, alt: $record.photo.name } }
      - { type: form, dataSource: { table: projects } } # same table, no mode: opens and saves this record
      - type: list
        dataSource: { table: tasks, filter: [{ field: id, operator: in, value: $record.tasks }] }
```

## Constraints

- `mode: single` reads the record named by the route parameter `param`. `$record.<field>` then fills text, `meta.title` and breadcrumb labels; `$record.createdAt.raw` prints the ISO instant.
- A `filter` beside `param` shows the record only when the filter admits it. Without `param`, the first record the visitor may read that matches; `404` only when she may read none of the table.
- A component with its own `dataSource` reads its own records; the page's record still fills its filter (`value: $record.id`). Every other component reads the page's record.
- In a list's row template, an edit form with `dataSource: { table, mode: single, filter: [{ field: id, operator: eq, value: $record.id }] }` shows and saves its row. A row its reader may not change is never changed through it.
- In an app with `auth`, a signed-in reader gets a favourites star beside the record, and opening it adds it to her recent items.
- `$record.<attachment>` is the file's address, ready for `src` or `href`; also `.name`, `.key`, `.url`, `.size`, `.mimeType`, and `.raw` for the stored value. A private bucket gets a link signed for one hour.
- A `multiple-attachments` column answers for its first file.
- `sovrium validate` warns on a bare token inside a files address (`/files/$record.photo`). Write `$record.photo.key` there.
- What each visitor may see of the record: **What Each Visitor Sees on a Page**.

## Prove it live

`/projects/1` shows the project's name as heading and tab title, its photo, a form holding its values, and only its tasks.

## Related use cases

- **Search as You Type**: a list that filters while the visitor types.
- **Record Detail Routes**: what the page answers for a missing record.
