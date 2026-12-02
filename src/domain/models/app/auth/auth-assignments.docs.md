# Assignments & Landing Guards

> The token that resolves which records a user may reach, and the page that stops an anonymous visitor before the landing resolver ever runs.

`$currentUser.assignments.<table>` is the list of record ids a user holds a grant for, on a table listed in `scopeTables`. Index it in a landing to open the first record.

```yaml
roles:
  - name: customer-admin
    defaultLanding: /portal/clients/$currentUser.assignments.clients[0]
    pickerLanding: /portal/select/clients
```

## Listing the records a user holds

Without an index, the token is the full id list. Filter a picker page with it.

```yaml
pages:
  - name: client-picker
    path: /portal/select/clients
    access: authenticated
    components:
      - type: list
        props: { id: clients }
        dataSource:
          table: clients
          filter:
            - field: id
              operator: in
              value: $currentUser.assignments.clients
        children:
          - type: text
            content: $record.name
```

Sovrium resolves the filter on the server from the session, so a user cannot widen it by editing a request.

Name a role to keep only its grants: `$currentUser.assignments.clients.customer-admin`. The structured form takes `role` beside `tableSlug`.

:::details When a token is refused or matches nothing

- A landing with two tokens, or a picker landing with one, is refused at load. Keep one token, on `defaultLanding`.
- A role no grant is made under resolves to no records.
- In a row rule, a role that `auth.roles` does not declare is refused at load. Declare it.

:::

## The page that guards `landingPath`

Declare a page at the `landingPath` address. Its access block sends an anonymous visitor to sign in. A signed-in visitor never sees it.

```yaml
auth:
  landingPath: /portal

pages:
  - name: portal-landing
    path: /portal
    access:
      require: authenticated
      redirectTo: /login
    components: []
```

**Without this page, an anonymous visitor is unguarded at that address.**

## Managing grants

A grant gives an account records of one scope table, under a role. An admin manages grants over the API.

| Request                                      | Does                                                                                               |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `POST /api/tables/user_access/records`       | Mints a grant from `{ fields: { user_id, table_slug, record_ids, role } }`: `201`                  |
| `GET /api/tables/user_access/records`        | Lists grants, oldest first; filter with `?user_id=`, `?user_email=`, `?table_slug=`, `?record_id=` |
| `GET /api/tables/user_access/records/:id`    | Reads one grant                                                                                    |
| `PATCH /api/tables/user_access/records/:id`  | Changes `record_ids`, `role`, or both                                                              |
| `DELETE /api/tables/user_access/records/:id` | Revokes and erases a grant: `204`                                                                  |

Every route answers `404` to anyone but an admin, the grant's own holder included. A change applies on the account's next request. Automations use the `auth` actions.

:::details When a grant is refused or merged

- A `user_id` no account holds, or a record id that is not a record of `table_slug`, answers `400` naming it. Nothing is stored.
- A record in the trash cannot be granted. A grant that already names a record keeps it through the trash, and a restore gives the access back.
- One account holds one grant per table and role. Minting another adds the records to it and answers `200`.
- Changing `role` to one the account already holds on that table folds the two: the older grant keeps its id.
- A `PATCH` naming `user_id` or `table_slug` is refused. Revoke and mint a new grant instead.
- With no `scopeTables`, the list is empty and minting answers `404`.

:::

:::details What a listed grant reads back

- `user_email` and `user_name` of its account, absent when the account no longer exists.
- `record_labels`, one per entry of `record_ids`: the record's first `single-line-text` field that is not `writeOnly`, or the id when there is none.
- Open realtime connections of the account reconnect under its new grants.
- `?user_email=` ignores case. `?table_slug=&record_id=` answers who holds one record.
- Scope tables use generated text ids, so the record routes take a text id there.

:::

## Seeding grants

`sovrium seed` reads grants from `seed/users.yaml`, naming records with `@<table>.<key>` references.

```yaml
# seed/users.yaml
users:
  - email: nadia@quayside.example
    name: Nadia Benali
    role: member
    grants:
      - table: projects
        records: ['@projects.harbour-refit', '@projects.quay-lighting']
        role: client
```

Entries for one account, table and role merge into one grant.

:::details When a seeded grant is refused

- A bare id, or a reference into another table, is refused when the file is read. Write `@<table>.<key>` for the grant's own table.
- An unknown key, a table not in `scopeTables` or an undeclared role is refused before anything is written, naming the account.
- A reference to a record in the trash is refused, and the account's grant is left as it was.
- With `--table`, only grants over the seeded tables are written.
- An `upsert` replay leaves each grant once, naming the records the file lists now.

:::

## Related reading

- **Post-Login Landing**: `landingPath`, `defaultLanding` and `pickerLanding`.
- **Groups**: membership-based permissions.
