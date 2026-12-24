# Field Permissions

> Who may read and write each column of a table, the defaults a viewer gets, and how a hidden field stays hidden everywhere.

Use when the person asks: "only HR sees salaries", "members can read the department but not change it", "a suggestion box admins read and members fill", "viewers should not see emails".

## Operation

`set_access` with a `field` says who may `see` or `change` one detail:

```bash
sovrium op set_access --json '{"entity": "Employees", "field": "Salary", "can": "see", "who": "roles", "roles": ["admin", "hr"]}'
```

## Config

A `fields` entry narrows one column. A left-out audience follows the table: `read` from the table's `read`, `write` from `create` and `update`.

```yaml
tables:
  - name: employees
    fields:
      - { id: 1, name: salary, type: currency, currency: EUR }
      - { id: 2, name: department, type: single-line-text }
      - { id: 3, name: feedback, type: long-text }
    permissions:
      read: authenticated
      fields:
        - { field: salary, read: [admin, hr], write: [admin] }
        - { field: department, read: all, write: [admin] }
        - { field: feedback, read: [admin], write: [member] } # a suggestion box
```

<!-- sovrium:options FieldPermissionSchema -->

## Constraints

- A field she may not read is left out of every answer; filtering, grouping or aggregating on it answers `404`.
- A field with no `write` rule is writable only by someone who may read it. To take input nobody reads back, name the writers.
- A refused write answers `404` on the records API, `Resource not found` (`-32603`) on the MCP tools, and a refusal in a hand-started automation, the record drawer and the AI chat.
- To freeze a field once a record reaches a state, use a lock in **Table Rules**: it answers `400` with its message, whoever writes.
- A `group:` entry in a `write` rule is matched against the caller's role only: it admits nobody but an admin.
- A signed-out visitor never holds `authenticated`: a field with `read: authenticated` is left out of what she receives, even the record she just created.
- With no `fields` entries, a `viewer` reads only fields named `name` or `title`, and a `member` everything but a currency field named `salary`. Viewers see no email, phone or currency field by default. The defaults trim a record, never hide it.
- Any `fields` entry replaces those defaults for every role. To show a viewer no rows, leave `viewer` out of `read`; a table with no `permissions` block is closed to her.
- A viewer's link to many records is left out. `narrowToReadable: true` on the link shows her the linked records she may read; lookups, rollups and counts through it stay hidden.
- Records and tables with no readable field, and how pages hide a field: **Hidden Fields and Records**. Fewer rows: **Row-Level Permissions**.

## Prove it live

Signed in as a `member`, `GET /api/tables/employees/records/1` answers without `salary`; filtering on `salary` answers `404`.
