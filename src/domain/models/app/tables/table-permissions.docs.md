# Table Permissions

> Role-based access control for a table, per-field read and write audiences, row-level predicates, and why an unauthorized read answers 404.

`permissions` says which roles may read, create, update and delete a table's records. Anyone refused gets `404`, never `403`, so probing cannot reveal which tables or records exist.

```yaml
permissions:
  read: all
  comment: authenticated
  create: [admin, editor]
  update: [admin, editor]
  delete: [admin]
```

| Value                 | Meaning                                      |
| --------------------- | -------------------------------------------- |
| `all`                 | Everyone, including unauthenticated visitors |
| `authenticated`       | Any signed-in user                           |
| `['admin', 'editor']` | Only the listed role names                   |

The built-in roles are `admin`, `member` and `viewer`, highest first; custom roles come from `auth.roles`. To narrow single columns see **Field Permissions**, and single rows **Row-Level Permissions**.

<!-- sovrium:options TablePermissionsSchema -->

## What an undeclared operation means

Declaring any operation gates the table: every operation left out is denied to everyone but admins. A table with no `permissions` block, or one with only `fields`, `inherit` or `override`, stays open to every role except `viewer`.

:::details Roles and writes at the edges

- A user whose role is empty, unset or not declared in `auth.roles` holds no role grant at all: `404` on every operation not open to `all` or `authenticated`. Her groups still grant what they name.
- Writing requires reading. Without `read`, an update, delete or upsert answers `404`. A `create` grant still files records, answered `201` with `{ "created": 1 }` and no values.
- A record her list does not admit (on a table in `auth.scopeTables`, one no assignment names) is a missing record to every write, button, MCP tool and automation.
- Groups (`group:ops`) and assignment roles open a table for reading only. To let someone write, give her a role that writes; a grant naming `viewer`, `all` or `authenticated` lets a viewer write.
- A grid offers New record, Import and the add-row line only to callers `create` admits.
- An inheriting table downloads (CSV, copy, print) to the roles its own `export` names, else its parent's, else everyone who may read it.

:::

## Comments

`comment` says who may post on a record; `readComments` says who among the record's readers sees the thread. Left out, `readComments` is everyone who may read the record.

```yaml
permissions:
  read: authenticated
  readComments: [admin, member]
  comment: [admin]
```

:::details How `readComments` and `comment` combine

- A reader outside `readComments` gets `404` on every comment route, no thread, no comment count, and is never offered as someone to mention.
- `comment` never reaches past `readComments`. A reader of the thread outside `comment` sees no comment box and no Reply.
- `readComments` follows `inherit`. Load refuses it when it names someone `read` does not admit, or when `comment` names someone it does not.

:::

## Opening a table to visitors

`create: all` lets a signed-out visitor create records, like a public form. `read: all` lets her list, read and aggregate them, on the API and on server-drawn pages.

```yaml
permissions:
  read: all
  create: all
```

On an app with `auth`, a page shows a signed-out visitor a table's rows only when its resolved `read` is `all`. On an app with no `auth` block, every visitor holds only what `all` grants.

:::details Visitor access details

- Anonymous creates are limited to 10 per address and 1,000 per table every 60 seconds, then `429` with `Retry-After`. The system is the author; a sent `created-by` is ignored.
- `update`, `delete` and the batch routes always need a session.
- A `HEAD` answers as its `GET` does, without the body.
- Row rules narrow a visitor's rows and figures. A field kept from her cannot be filtered, grouped or aggregated (`404`). Asking for deleted records is refused.
- Access is judged on the grants after `inherit` and `override`: an `override` narrowing `read` or `create` to `authenticated` closes the table to visitors (`401`), comments included.
- On an app with no `auth`, an operation not opened with `all` answers `404`, on the API, in `GET /api/tables` and on every page.
- The operator console shows the app's tables under the app's own sign-in.

:::

## A password that opens a table

`readPassword` lets a visitor who typed a page's password read the table as if its `read` were `all`.

```yaml
permissions:
  read: [admin]
  readPassword: $env.MEMBERS_PASSWORD
```

It names the variable a page's `access.password` names. It never allows a write and never shows a field kept from visitors.

:::details `readPassword` rules

- The variable must hold at least 12 characters; a start or reload with a shorter value is refused, naming the variable. A refused reload keeps the running config.
- `sovrium validate` and a start refuse a literal password, a variable with a default, one no page asks for, and one on a table anyone may read.
- The unlock is the page's own cookie. A password in a header, query or body opens nothing.
- A signed-in account reads what her roles grant, unlock or not.
- It opens the records API, server-drawn pages, record pages and search. In an app with no `auth`, also saved views and the CSV export. The JSON export, RSS feed, sitemap, history, real-time, MCP and chat stay closed.
- Every unlocked answer carries `Cache-Control: private, no-store`; such apps also send `Vary: Cookie`.

:::

## Restore and permanent delete

Restore shares the `delete` grant: whoever may trash a record may bring it back. `?permanent=true` is reserved for `admin` on every table, whatever `permissions` says; anyone else gets `404`.

## Resource and action permissions

A broader context, such as an API key, maps each resource to its allowed actions; `*` means every action.

```yaml
users: [read, list]
posts: [create, read, update, delete]
analytics: ['*']
```
