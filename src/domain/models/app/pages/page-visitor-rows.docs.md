# What Each Visitor Sees on a Page

> A page shows each visitor only the rows and fields she may read, and leaves out or empties the components bound to a table she may not read.

Use when the person asks: "will members see the salaries on this page?", "why is the board missing for viewers?", "visitors see an empty table", "hide this page's data from people who are not signed in".

## Operation

`set_access` decides who may `see` a table or one of its details; the page follows:

```bash
sovrium op set_access --json '{"entity": "Employees", "field": "Salary", "can": "see", "who": "roles", "roles": ["admin"]}'
```

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: employees
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: salary, type: currency, currency: EUR }
    permissions:
      read: authenticated # signed-out visitors see no row
      fields: [{ field: salary, read: [admin] }] # never printed for anyone else
pages:
  - { name: team, path: /team, components: [{ type: table, dataSource: { table: employees } }] }
```

## Constraints

- A page reads rows exactly as the records API lists them for its visitor: only the rows the row-level rule shows her, and no field she may not read. Pagers count those rows.
- A record she may not read, or one in the trash, answers `404` as one that does not exist. A list, a search and a pager leave it out.
- A form fills and saves only the fields she may read. A field she may not read is never printed, and saving leaves it as it was. A create `form` with no `fields` offers inputs only for the fields she may write.
- In an app with `auth`, a signed-out visitor reads a table only when its `permissions.read` is `all`. A table with no `permissions` block shows her nothing.
- Over a table she may not read, these are left out of her page wherever they sit (slot, row, specimen, card): `kanban`, `event-calendar`, `gallery`, `carousel`, `chart`, `timeline`, `map`, `tree`, `list`, `progress`, `record-picker`, `message-scroller`, a record `sheet`, and a `form` editing one of its records.
- Components that keep a shape show nothing of that table: a grid renders empty without columns, a `kpi` keeps its label with a neutral value, a section draws no row, a `select`, `native-select` or `combobox` offers no option, a `record-field` or `avatar` shows its empty state, a `matrix` or `graph` draws only nodes of tables she may read.
- A list sorted or filtered on a count over links she partly reads orders as her records list does.

## Prove it live

Signed in as a `member`, `/team` lists names with no Salary column; signed out, the page draws the grid with no row.
