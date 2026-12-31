# Access Grants

> Give an account some records of a scope table under a role: the admin API, what a grant reads back, and seeding grants.

Use when the person asks: "give Nadia access to these two projects", "who has access to this client?", "revoke someone's access to a record".

## Operation

No operation ships for this yet: use the API or the seed file below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles: [{ name: client, level: 20 }]
  scopeTables: [projects]
tables:
  - name: projects
    fields: [{ id: 1, name: name, type: single-line-text }]
```

Seed grants from `seed/users.yaml`, read by `sovrium seed` (never by `sovrium validate`):

```yaml
users:
  - email: nadia@quayside.example
    name: Nadia Benali
    role: member
    grants:
      - {
          table: projects,
          records: ['@projects.harbour-refit', '@projects.quay-lighting'],
          role: client,
        }
```

A grant gives an account records of one table listed in `auth.scopeTables`, under a role. An admin manages grants:

- `POST /api/tables/user_access/records` mints one from `{ fields: { user_id, table_slug, record_ids, role } }`: `201`.
- `GET /api/tables/user_access/records` lists grants, oldest first; filter with `?user_id=`, `?user_email=`, `?table_slug=`, `?record_id=`. `GET …/:id` reads one.
- `PATCH /api/tables/user_access/records/:id` changes `record_ids`, `role`, or both. `DELETE …/:id` revokes and erases it: `204`.

Automations use the `auth` actions. A change applies on the account's next request, and its open realtime connections reconnect under the new grants.

## Constraints

- Every route answers `404` to anyone but an admin, the grant's own holder included. With `auth.passkeys.requireForAdmin` on, so does an admin's password session or API key.
- A grant's role rules the records it names. Changing, deleting or restoring any other record of the table follows the account's own role (`404` when it does not write).
- A `user_id` no account holds, or a record id that is not a record of `table_slug`, answers `400` naming it. Nothing is stored.
- A record in the trash cannot be granted. A grant that already names a record keeps it through the trash, and a restore gives the access back.
- One account holds one grant per table and role. Minting another adds the records to it and answers `200`. Changing `role` to one the account already holds on that table folds the two: the older grant keeps its id.
- A `PATCH` takes `record_ids` and `role`, under `fields`. Another name answers `400` naming it: for another `user_id` or `table_slug`, revoke and mint a new grant. A role alone changes on every record of the grant.
- In an app serving customer organisations, a grant opens records of one organisation, and its role counts there alone. Naming records of two answers `400`: mint one grant for each.
- With no `scopeTables`, the list is empty and minting answers `404`.
- A listed grant reads back `user_email` and `user_name` (absent when the account no longer exists) and `record_labels`, one per entry of `record_ids`: the record's first `single-line-text` field that is not `writeOnly`, or the id. `?user_email=` ignores case; `?table_slug=&record_id=` answers who holds one record. Scope tables use generated text ids, so the record routes take a text id there.

## Constraints on seeded grants

- Records are named with `@<table>.<key>` references; a bare id, or a reference into another table, is refused when the file is read.
- An unknown key, a table not in `scopeTables` or an undeclared role is refused before anything is written, naming the account.
- A reference to a record in the trash is refused, and the account's grant is left as it was.
- Entries for one account, table and role merge into one grant. With `--table`, only grants over the seeded tables are written. An `upsert` replay leaves each grant once, naming the records the file lists now.

## Prove it live

`GET /api/tables/user_access/records?user_email=nadia@quayside.example` as an admin lists one grant on `projects` with two `record_labels`.
