# Auth, RBAC and Rate Limiting

> An MCP connection is an authenticated actor calling your data, and is treated as one: the two credentials, the five layers a call passes through, and what auditing and limits catch.

A tool call runs through the same role, field and row rules as the same request from a person's session. There is no AI bypass. The defaults below keep it audited and rate-limited.

```bash
MCP_AUDIT_ENABLED=true        # record every tool call
MCP_RATE_LIMIT_PER_DAY=5000   # per credential
MCP_EXPOSE_INTERNALS=false    # hide auth and system tables from admins too
```

## Two credentials, picked by header

Both credentials are live at once. The header on each request picks the verifier, so one failing never falls back to the other.

| Header                  | Verified as                                  | Best for                                   |
| ----------------------- | -------------------------------------------- | ------------------------------------------ |
| `x-api-key`             | A self-service API key                       | Scripts, CI jobs, anything non-interactive |
| `Authorization: Bearer` | An OAuth 2.1 access token, verified upstream | Desktop and IDE clients that can sign in   |

Both come from the auth layer, so `MCP_ENABLED=true` needs an `auth` block. Without one the server refuses to boot.

:::details When a credential is refused

- An API key on `Authorization: Bearer` is not an access token and answers `401`. Send it on `x-api-key`, as everywhere else in the API.
- With `auth.passkeys.requireForAdmin` on, an admin's API key never reaches the admin-only tools. Only an OAuth access token authorised from a passkey session does. The key keeps every table, action and automation tool its owner's role allows.
- A leftover `MCP_TOKEN_ADMIN`, `MCP_TOKEN_MEMBER`, `MCP_TOKEN_VIEWER` or `MCP_AUTH_STRATEGY` refuses the boot. Unset them, enable API keys in `auth`, and create a key as a user holding the role the client needs.

:::

## Every caller is a user

Each credential belongs to a real user, and that user's role is read on every call.

- Demote someone and every key they hold narrows on the next call.
- Ban them and their keys stop working.
- Signing out deactivates their OAuth access tokens at once.
- Keys are hashed at rest, shown once, and revocable one by one.
- Row-level rules apply, scoped to that user.

## Five layers, all of which must pass

| Layer                    | Answers                                            |
| ------------------------ | -------------------------------------------------- |
| `aiAccess` on the entity | Is this eligible to appear as a tool at all?       |
| `MCP_ENABLED`            | Is the server running?                             |
| Role permissions         | May this actor perform this operation?             |
| Field-level permissions  | Which columns appear in the schema and the result? |
| Row-level rules          | Which records are visible?                         |

**`aiAccess` widens what is offered, never what is permitted.** A viewer's key can only read and list, even where `aiAccess` allows writes. At worst, a role sees through a tool what it could already fetch over the API.

Roles are read as the records API reads them: custom roles, `group:` grants and assignment roles included. A key owned by an `editor` is an `editor` to your tables.

:::details What a tool call is refused, and how

- Read and list tools exist only where the caller's records list would answer. Write tools exist only where the table's `permissions` admit that write.
- A hidden tool called by name answers `-32601 Tool not found`, naming no role, and writes nothing. The call-time check is the gate; hiding is a convenience.
- A row outside the caller's row-level rules answers `Resource not found`. An update or delete of a row the caller cannot read or write is refused before anything is touched, and echoes nothing of the row.
- On a table the caller may not read, an update answers `Resource not found` and a delete `"success": false`, whether or not the record exists.
- A create outside the `create` rule, such as a record filed under someone else's name, writes nothing.
- Value rules match the records API: required fields, formats, choice and link limits, attachments. A rejected value is invalid params with the records API's sentence.
- A field the caller may not write, and an undeclared field, both answer `Resource not found`. A caller who may read and write every field is told the undeclared field as invalid params.
- A duplicate `unique` value held by a record the caller cannot read answers `Resource not found`. Other database failures answer a fixed sentence, never the database's text.
- Writing `id`, `created_at`, `updated_at`, `deleted_at` or an authorship column the table does not declare is refused: `Cannot write to readonly field '<name>'`. So is a `created-at`, `updated-at` or `deleted-at` field the table declares, whatever its name.
- A viewer is refused every action template, listed or named by hand. Every other role is offered it: `aiAccess` on a template is a grant to every member and to every client a member authorised.
- No template or automation whose steps reach an `instance` action is ever a tool. `sovrium validate` refuses such a config.
- Action templates and manual automations write as the caller. A record the table's rules exclude fails the step untouched.
- An action-template argument that cannot be placed safely (in a URL, a JSON body, an email body, an address field taking one address) is an invalid-params error naming the prop. Nothing runs.
- A manual automation is listed exactly when the caller's role meets its `requiredRole`. A paused automation is not listed until resumed.

:::

## Audit

With `MCP_AUDIT_ENABLED` on, the default, every tool call goes to the system tool-call table and the activity stream, failed calls included. Admins read that table back through MCP; that read is not itself recorded.

Turning auditing off is allowed for compliance cases. Keep it on otherwise: an assistant's calls are the ones you will need to reconstruct.

:::details What the tool-call trail keeps

- For a tool over your own tables, the row keeps the arguments sent and the answer returned.
- For admin read tools and raw internal tools, it keeps each argument's name, numbers and true/false values, and `"[withheld]"` for every other value. A successful call's output is `{ "withheld": true, "bytes": … }`. This holds whatever `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED` says.
- The trail's raw list leaves out the client's session id and the request id. Filtering on either is refused like an unknown column.
- Erasing a person's account deletes the rows of calls they made. Calls others made about them stay, holding no value that names them.
- Run-history lists, run reads and the automations overview also write an admin audit log entry, once per call, as the owner of the credential. A not-found read writes none. `MCP_AUDIT_ENABLED=false` never silences that log.

:::

## Rate limiting

| Variable                    | Default | Scope          |
| --------------------------- | ------- | -------------- |
| `MCP_RATE_LIMIT_PER_MINUTE` | `60`    | Per credential |
| `MCP_RATE_LIMIT_PER_DAY`    | `5000`  | Per credential |

Over the limit, a request answers HTTP `429` with `Retry-After` and `X-RateLimit-Limit`, `-Remaining` and `-Reset`, and a JSON-RPC `-32603` error in the body. The daily ceiling stops a model in a retry loop from running all night.

Before either, each request counts against the instance's per-address limit, `API_IP_RATE_LIMIT`, shared with the HTTP API. Past it, the request gets the platform's plain `429`.

## Admin internals

By default, admins get read-only tools over the auth and system tables, plus the admin read tools. Members and viewers are never offered them, and a call by name is refused. Prefer an admin read where one exists: it answers a redacted body and writes its audit event.

A raw list answers newest first and takes four optional arguments:

```json
{ "where": { "status": "failed" }, "since": "2026-03-14T08:30:00Z", "limit": 50 }
```

| Argument | Meaning                                                                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `limit`  | Rows per page, `1` to `1000`, default `50`.                                                                                                            |
| `since`  | An ISO 8601 instant: keep the rows whose time column is at or after it. Refused on a table with no time column, and refused when it is not an instant. |
| `where`  | An object of `column: value` pairs, each an equality, all of which must hold.                                                                          |
| `after`  | The `id` of the last row of the previous page: the next page continues the same order strictly after it. An empty page is the end.                     |

Times come back as UTC instants with milliseconds (`2026-03-14T09:30:00.125Z`) on both engines. A time copied from an answer finds its row again in `where`.

:::details When a `where` filter is refused

- A column the rows do not answer, withheld or unknown, is refused with the same message.
- A value its column cannot hold is refused as invalid arguments, with a message that repeats neither value nor column. A flag takes `true` or `false` (`0` or `1` too on SQLite), a number column a number or numeric string, a text column a string or number. `null` matches an empty value.
- A time column takes a date-time with a zone (`Z` or `+02:00`) or a bare date read as midnight UTC. A time without a zone, or an epoch number, is refused. The match is exact to the millisecond, so ask a window with `since`.
- A JSON column cannot be filtered.

:::

:::details What internals never show

- Secret columns: session tokens, IP addresses and user agents, account credentials, verification codes, two-factor secrets, webhook secrets, a submission's share token and its submitter's IP, IP hash and user agent, and a link's password hash.
- Personal values: a form submission's body, a guest's email address, and the record write an agent proposed on an approval request. The request's message stays. Read a submission body through the admin submission read with `reveal`.
- The tables holding a connection's OAuth tokens get no tool. Read connections through the admin read tools.
- A run erased with a person's account reads back marked as erased, without its values.
- The bytes of files kept in the database: a stored-file row answers its id, its file record and its write count.

:::

Set `MCP_EXPOSE_INTERNALS=false` to remove both families and refuse them by name, admins included. Do this when the server is meant for business data only. The configuration reads ignore this switch.

With `auth.passkeys.requireForAdmin` on, these tools and the configuration reads answer only an OAuth token authorised from a passkey session. Any other admin credential is refused by name, before `MCP_EXPOSE_INTERNALS` is consulted, and no audit entry is written.
