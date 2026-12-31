# View Access and Feeds

> Decide who may open a view, open one to visitors without an account, and what a reader sees of a field hidden from her.

Use when the person asks: "let visitors see the open campaigns without signing in", "the sales group may see this view but not the whole table", "publish a public list of upcoming deadlines", "hide the owner's email from the public view".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: campaigns
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: status, type: single-line-text }
      - { id: 3, name: deadline, type: date }
      - { id: 4, name: owner_email, type: email }
      - { id: 5, name: disabled, type: checkbox }
    permissions: { read: [admin, member] }
    views:
      - id: open_campaigns
        name: Open campaigns
        fields: [name, status, deadline] # a public view must list its fields
        filters: { and: [{ field: disabled, operator: isFalse, value: false }] }
        sorts: [{ field: deadline, direction: asc }]
        permissions: { public: true } # or read: [admin, group:sales]
```

## Constraints on a view's grant

- A view answers the table's readers unless it declares its own `read`, which replaces the table's `read` for this view, so it may admit roles the table refuses. Field grants and row rules still apply.
- `read` takes `'all'`, `'authenticated'`, or roles and `group:<name>` entries. `read: 'all'` means every signed-in role; only `public: true` admits visitors. In an app with no `auth` block, `read: 'all'` admits visitors too.
- A reader the table refuses and the view lets in gets the fields the view lists: in the rows, in the groups, and in the view's definition. A view with no `fields` gives her every field she may read.
- Writes stay on the table's permissions.
- A caller the view does not admit gets `404`, as for a view that does not exist.
- `GET /api/tables/:t/views` answers the table's readers and lists only the views the caller may open.
- A visitor's own `filter` only narrows the view. A filter or sort on a column the view does not list answers `404`, as one on a column the table does not have.
- On a table with `rowLevelPermissions`, a visitor gets the rows a rule without `$currentUser` keeps for everyone. A rule naming `$currentUser` keeps none for her.
- Publishing a view as a file a spreadsheet reads live: **View Feeds for Spreadsheets**.

## Constraints on hidden fields

- A view still filters and sorts on a field its reader may not read. She sees the rows, never the field.
- A view never groups by such a field for her: she gets it ungrouped.
- The definition a view serves keeps only the fields she may read, in its `fields`, filters, `sorts` and `groupBy`. A filter value on a column she may read is shown as written.
- The definition of a table or a view names a lookup, a rollup or a count only to a reader who may read what it copies.
- `sovrium validate` names each view that filters or sorts on a field some readers may not read, and who they are. The config still loads.

## Prove it live

Signed out, `GET /api/tables/campaigns/views/open_campaigns/records` lists the enabled campaigns' `name`, `status` and `deadline`, never `owner_email`; `GET /api/tables/campaigns/records` answers `404`.

<!-- sovrium:options ViewPermissionsSchema -->
