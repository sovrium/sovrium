# Field Permissions

> Who may read and write each column of a table, the defaults a viewer gets, and how a hidden field stays hidden everywhere.

A `fields` entry narrows who may read or write one column. A left-out audience follows the table: `read` from the table's `read`, `write` from `create` and `update`.

```yaml
permissions:
  read: authenticated
  fields:
    - { field: salary, read: [admin, hr], write: [admin] }
    - { field: department, read: all, write: [admin] }
```

A field you may not read is left out of every answer, and filtering, grouping or aggregating on it answers `404`.

<!-- sovrium:options FieldPermissionSchema -->

## Writing a field you cannot read

A field with no `write` rule is writable only by someone who may read it. To take input nobody reads back, name the writers explicitly:

```yaml
permissions:
  fields:
    - { field: feedback, read: [admin], write: [member] } # a suggestion box
```

To freeze a field once a record reaches a state, use a lock in **Table Rules**.

:::details Field write refusals

- A refused write answers `404` on the records API, `Resource not found` (`-32603`) on the MCP tools, and a refusal in a hand-started automation, the record drawer and the AI chat.
- A lock in **Table Rules** answers `400` with your message, whoever writes.
- A `group:` entry in a `write` rule is matched against the caller's role only, so it admits nobody but an admin.
- A signed-out visitor never holds `authenticated`: a field with `read: authenticated` is left out of what she receives, even the record she just created.

:::

## Viewer defaults

With no `fields` entries, a `viewer` reads only fields named `name` or `title`, and a `member` everything but a currency field named `salary`. The defaults trim a record, never hide it. Any `fields` entry replaces them for every role:

```yaml
permissions:
  read: [admin, member, viewer]
  fields:
    - { field: email, read: [admin, member] } # viewers lose email
    - { field: salary, read: [admin] }
```

For fewer rows, see **Row-Level Permissions**.

:::details Viewer defaults at the edges

- A viewer's link to many records is left out. `narrowToReadable: true` on the link shows her only the linked records she may read; lookups, rollups and counts through it stay hidden.
- Viewers see no email, phone or currency field by default. To show a viewer no rows, leave `viewer` out of `read`.
- Whether she reads the table at all is its `read`: a table with no `permissions` block is closed to her.

:::

## A record with no readable field

:::details When a record or a whole table disappears

- Where `fields` entries, `auth.scopeTables` or a write-only field decide what you read, a record with no field you may read is hidden: left out of lists, totals and figures, `404` by id.
- A role that may read no field of a table gets `404` on the whole table: list, records, aggregate, export, definition, views and `GET /api/tables/<table>/permissions`. `GET /api/tables` leaves it out, and grids bound to it are not drawn.
- A table whose every field is computed through a link to a table you may not read counts as one with no readable field.
- On a table in `auth.scopeTables`, a record an assignment names is read with every field your role or the assignment's role may read.
- `GET /api/favorites` and `GET /api/recent` list only records your list of their table admits. Keeping one on a table you may not list answers `404`.

:::

:::details How pages hide a field

- A field you may not read is never rendered: not in a `$record.*` value, a form prefill, a column, a colour, a card line or a search field. Its name, label and options never reach the page.
- A component left with nothing to show is dropped. A record page for a row you may not read answers `404`.
- A page's own `access` never widens this: a public page over a table with `read: authenticated` shows a visitor no records.
- A field declared under an engine column's name (`created_by`) follows its own `read` rule everywhere; an undeclared engine column stays readable.
- In `GET /api/tables/<table>/permissions`, each readable field reports `{ read: true, write: … }`, and the table flags never claim an operation the API would refuse. A kanban grouped on an unreadable field offers no drag.

:::
