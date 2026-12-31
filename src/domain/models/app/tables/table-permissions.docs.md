# Table Permissions

> Role-based access control for a table, per-field read and write audiences, row-level predicates, and why an unauthorized read answers 404.

Use when the person asks: "only admins can delete clients", "members can add orders but not delete them", "who can see the invoices?", "only managers can comment", "viewers should only read".

## Operation

`set_access` says who may `see`, `add`, `change` or `delete` a kind of thing (`who`: `anyone`, `signed-in`, or `roles` with a `roles` list). For signed-in people it turns sign-in on:

```bash
sovrium op set_access --json '{"entity": "Clients", "can": "delete", "who": "roles", "roles": ["admin"]}'
```

`comment`, `readComments` and `export` have no operation yet: edit the config.

## Config

```yaml
tables:
  - name: clients
    fields: [{ id: 1, name: company, type: single-line-text }]
    permissions:
      read: authenticated # any signed-in user
      create: [admin, member] # only these roles
      update: [admin, member]
      delete: [admin]
      comment: [admin] # who may post on a record
      readComments: [admin, member] # who among the readers sees the thread
```

<!-- sovrium:options TablePermissionsSchema -->

## Constraints

- `all` is everyone, signed-out visitors included; `authenticated` any signed-in user; a list names roles. The built-in roles are `admin`, `member` and `viewer`, highest first; others come from `auth.roles`.
- Anyone refused gets `404`, never `403`, so probing cannot reveal which tables or records exist.
- Declaring any operation gates the table: every operation left out is denied to everyone but admins (`comment` has its own rule, below). A table with no `permissions`, or only `fields`, `inherit` or `override`, stays open to every role except `viewer`.
- A user whose role is empty, unset or not in `auth.roles` holds no role grant: `404` on every operation not open to `all` or `authenticated`. Her groups still grant what they name.
- Writing requires reading: without `read`, an update, delete or upsert answers `404`. A `create` grant still files records, answered `201` with `{ "created": 1 }` and no values.
- On a table in `auth.scopeTables`, a record no assignment of hers names is a missing record to every write, button, MCP tool and automation.
- A group (`group:ops`) opens the operations that name it. A role held through an assignment counts only on a table that declares `rowLevelPermissions`.
- An account whose role is `viewer` reads through a group or an assignment and never writes through one: only a grant naming `viewer`, `all` or `authenticated` lets her write.
- A grid offers New record, Import and the add-row line only to callers `create` admits.
- An inheriting table downloads (CSV, copy, print) to the roles its own `export` names, else its parent's, else everyone who may read it.

## Constraints on comments

- `comment`, left out: with a `comments` block on the table, every signed-in reader posts, a `viewer` included; write a list of roles to narrow it. With no such block, a table that gates any operation takes no comment, not even an admin's.
- `readComments`, left out, is everyone who may read the record. A reader outside it gets `404` on every comment route, no thread, no count, and is never offered as someone to mention.
- `comment` never reaches past `readComments`: a thread reader outside `comment` sees no comment box and no Reply. `readComments` follows `inherit`.
- Refused at load: `readComments` naming someone `read` does not admit, or `comment` naming someone `readComments` does not.

## Constraints on deletes and keys

- Restore shares the `delete` grant. `?permanent=true` is reserved for `admin` on every table; anyone else gets `404`.
- A broader context, such as an API key, maps each resource to its allowed actions, `*` for every action: `{ users: [read, list], posts: [create, read, update, delete], analytics: ['*'] }`.
- Narrower rules: **Field Permissions** (columns), **Row-Level Permissions** (rows). Opening a table to signed-out visitors or behind a password: **Public Tables and Password Access**.

## Prove it live

Signed in as a `member`, `DELETE /api/tables/clients/records/1` answers `404`; as an `admin`, `200`.
