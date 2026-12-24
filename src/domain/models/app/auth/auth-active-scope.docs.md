# Active Scope

> Let a user who holds several records of a scope table pick the one in context, and filter pages by it.

Use when the person asks: "switch between my client companies", "choose which company I am working on", "show only the selected client's data".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles: [{ name: customer-admin, level: 20 }]
  scopeTables: [clients]
  landingPath: /portal
tables: [{ name: clients, fields: [{ id: 1, name: name, type: single-line-text }] }]
```

In a multi-tenant app, one user may hold grants on several records of a scope table, such as a finance director for three client companies. The endpoints:

- `POST /api/session/active-scope/:tableSlug` sets the record in context; `403` if the user holds no grant on it.
- `GET /api/session/active-scope/:tableSlug` returns the record in context, or null.
- `DELETE /api/session/active-scope/:tableSlug` clears it.

A page filter reads the choice as `$currentUser.activeAssignment`.

## Constraints

- Sovrium checks the choice against the user's grants on every read, so a stale or forged value falls back to her first record.
- A table slug not in `scopeTables` answers `404`.
- `scopeTables` must name tables of the app, with no duplicates.
- A row-level rule naming `$currentUser.activeAssignment` is refused. Scope the rule with `$currentUser.assignments.<table>` instead.

## Prove it live

`POST /api/session/active-scope/clients` with a record she holds no grant on answers `403`; with one she holds, `GET` on the same path returns it.
