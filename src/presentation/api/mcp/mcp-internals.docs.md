# MCP Admin Internals

> The raw read-only tools an admin's client gets over the auth and system tables: how to filter and page them, what they never show, and how to switch them off.

Use when the person asks: "let Claude read the sign-in history", "ask the assistant which automation runs failed since this morning", "hide system tables from the AI", "Claude says unknown column".

## Operation

No operation ships for this yet: an admin's AI client calls `{app}_auth_*_list` and `{app}_system_*_list`; the operator switches them off with `MCP_EXPOSE_INTERNALS=false`.

## Config

The arguments of a raw list:

```json
{ "where": { "status": "failed" }, "since": "2026-03-14T08:30:00Z", "limit": 50 }
```

## Constraints on reading

- Admins only, by default. Members and viewers are never offered them, and a call by name is refused. Prefer an admin read where one exists: it answers a redacted body and writes its audit event.
- In an app serving organisations, a key or a connection answers the rows of its own organisation alone. A table whose rows carry none, such as `auth.user`, and an admin read of the whole app, such as the accounts, are not offered to it and answer `-32601 Tool not found`.
- A raw list answers newest first. `limit`: rows per page, `1` to `1000`, default `50`. `after`: the `id` of the last row of the previous page; an empty page is the end.
- `since`: an ISO 8601 instant, keeping rows whose time column is at or after it. Refused on a table with no time column, or when it is not an instant.
- `where`: `column: value` pairs, each an equality, all of which must hold. A column the rows do not answer, withheld or unknown, is refused with the same message.
- A `where` value its column cannot hold is refused as invalid arguments, repeating neither value nor column. A flag takes `true` or `false` (`0` or `1` too on SQLite), a number column a number or numeric string, a text column a string or number. `null` matches an empty value. A JSON column cannot be filtered.
- A `where` on an error that shows `***` answers no row. Filter on `status` instead.
- A time column takes a date-time with a zone (`Z` or `+02:00`) or a bare date read as midnight UTC; a time without a zone, or an epoch number, is refused. The match is exact to the millisecond, so ask a window with `since`.
- Times come back as UTC instants with milliseconds (`2026-03-14T09:30:00.125Z`) on both engines; a time copied from an answer finds its row again in `where`.

## Constraints on what they never show

- Secret columns: session tokens, IP addresses and user agents, account credentials, verification codes, two-factor secrets, webhook secrets, a submission's share token and its submitter's IP, IP hash and user agent, and a link's password hash.
- Personal values: a form submission's body, a guest's email address, and the record write an agent proposed on an approval request (the request's message stays). The `system_automation_runs` tools mask write-only fields and credential headers in trigger data, and refuse a `where` on trigger data.
- The tables holding a connection's OAuth tokens get no tool. A run emptied with a person's account reads back marked as erased; a run her email started is deleted and does not read back. A stored-file row answers its id, its file record and its write count, never the bytes.
- `MCP_EXPOSE_INTERNALS=false` removes these and the admin read tools, refusing them by name, admins included. With `auth.passkeys.requireForAdmin` on, they answer only a passkey-session OAuth token; any other admin credential is refused by name, before `MCP_EXPOSE_INTERNALS` is consulted, with no audit entry.

## Prove it live

Call `{app}_system_automation_runs_list` with `{ "where": { "status": "failed" }, "limit": 5 }` as an admin: at most five failed runs, newest first.
