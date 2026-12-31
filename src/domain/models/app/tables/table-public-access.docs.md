# Public Tables and Password Access

> Open a table to signed-out visitors, or to visitors who typed a page's password, and what they may then do.

Use when the person asks: "anyone can submit a request without an account", "show the product catalogue to everyone", "members-only page behind a password", "let visitors read but not change".

## Operation

`set_access` with `who: anyone` opens one operation to visitors:

```bash
sovrium op set_access --json '{"entity": "Requests", "can": "add", "who": "anyone"}'
```

It needs consent first when it would open existing records to anyone. `readPassword` has no operation yet: edit the config.

## Config

```yaml
env: [{ key: MEMBERS_PASSWORD }]
tables:
  - name: requests
    fields: [{ id: 1, name: message, type: long-text }]
    permissions:
      read: all # list, read and aggregate, on the API and server-drawn pages
      create: all # like a public form
  - name: member_news
    fields: [{ id: 1, name: title, type: single-line-text }]
    permissions:
      read: [admin]
      readPassword: $env.MEMBERS_PASSWORD # the variable the page below asks for
pages:
  - {
      name: news,
      path: /news,
      access: { require: all, password: $env.MEMBERS_PASSWORD },
      components: [],
    }
```

## Constraints on visitors

- On an app with `auth`, a page shows a signed-out visitor a table's rows only when its resolved `read` is `all`. On an app with no `auth` block, every visitor holds only what `all` grants; an operation not opened with `all` answers `404` on the API, in `GET /api/tables` and on every page.
- Anonymous creates are limited to 10 per address and 1,000 per table every 60 seconds, then `429` with `Retry-After`. The system is the author; a sent `created-by` is ignored.
- On an app with `auth`, `update`, `delete` and the batch routes need a session. With no `auth` block, each follows its operation: `update: all` lets a visitor change records, one by one or in a batch. A `HEAD` answers as its `GET`, without the body.
- Row rules narrow a visitor's rows and figures. A field kept from her cannot be filtered, grouped or aggregated (`404`). Asking for deleted records is refused.
- Access is judged after `inherit` and `override`: an `override` narrowing `read` or `create` to `authenticated` closes the table to visitors (`401`), comments included.
- The operator console shows the app's tables under the app's own sign-in.

## Constraints on `readPassword`

- A visitor who typed the page's password reads the table as if its `read` were `all`. It never allows a write and never shows a field kept from visitors.
- Refused at start or reload, naming the variable: a value under 12 characters (a refused reload keeps the running config).
- Refused by `sovrium validate` and a start: a literal password, a variable with a default, one no page asks for, one on a table anyone may read.
- The unlock is the page's own cookie: a password in a header, query or body opens nothing. A signed-in account reads what her roles grant, unlock or not.
- It opens the records API, server-drawn pages, record pages and search; with no `auth`, also saved views and the CSV export. The JSON export, RSS feed, sitemap, history, real-time, MCP and chat stay closed.
- Every unlocked answer carries `Cache-Control: private, no-store`; such apps also send `Vary: Cookie`.

## Prove it live

Signed out, `POST /api/tables/requests/records` answers `201`, and `PATCH` on the same record answers `404`, or `401` in an app with `auth`.
