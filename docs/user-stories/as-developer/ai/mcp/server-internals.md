# Admin Internals (Auth + System pgSchemas) as Read-Only MCP Tools

> **Feature Area**: AI - MCP - Server (Internals)
> **Schema**: `src/domain/models/app/tables/internal-tables.ts`
> **E2E Spec**: `specs/ai/mcp/server-internals.spec.ts`

## US-AI-MCP-SERVER-INTERNALS: Expose auth and system pgSchema tables read-only to admin role

**As a** developer or operator with admin-role MCP access,
**I want to** introspect Sovrium's `auth` and `system` tables (users, sessions, automation runs, audit log, webhook deliveries, AI tool calls) directly through MCP,
**so that** I can ask my AI assistant about the application's runtime state ("list users created this week", "show me the latest webhook deliveries") without exposing those tables to non-admin clients or shipping secret-bearing columns over the wire.

> Order, filters and paging of the application's run history are the job of [`server-admin-reads.md`](server-admin-reads.md) (`US-AI-MCP-SERVER-ADMIN-READS`), whose run-history tools reuse the admin API's filtered, newest-first, cursored read.

### How It Works

When `MCP_ENABLED=true` AND `MCP_EXPOSE_INTERNALS=true` (default), the platform automatically generates **read-only** MCP tools for every table in the hardcoded `InternalTableRegistry` (`src/domain/models/app/tables/internal-tables.ts`). The registry is **operator-stable infrastructure data** — Sovrium's developers maintain it, and the schema author cannot configure it.

**Tool naming**: `{appName}_auth_{table}_{op}` and `{appName}_system_{table}_{op}` (e.g. `crm_auth_user_list`, `crm_system_audit_log_list`).

**Operations exposed**: Only `read` and `list`. No create/update/delete tools are generated for internal tables. The admin's MCP surface is strictly observational.

**Prefer the admin read tools.** Where an admin read exists for the same data — run history above all — `{appName}_admin_*` is the better surface: it answers the admin API's own shaped, redacted, cursored body and writes its audit event. The raw `_list` tools stay for the tables no admin read covers, and their descriptions name the admin tool when one exists.

**Listing arguments** (all optional, all composable):

| Argument | Meaning                                                                                                                                                                                                                                                                 |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `limit`  | Rows per page, `1`–`1000`, default `50`.                                                                                                                                                                                                                                |
| `since`  | An ISO 8601 instant: keep the rows whose time column is at or after it. Refused on a table with no time column, and refused when it is not an instant.                                                                                                                  |
| `where`  | An object of `column: value` pairs, each an equality, all ANDed. Only a column the table answers may be named; a denylisted column is refused with the same message as a column that does not exist, so a filter can never be used to test a guess at a withheld value. |
| `after`  | The `id` of the last row of the previous page: the next page continues the same order strictly after it. An empty page means the end.                                                                                                                                   |

Rows answer **newest first** by the table's time column (`created_at`, or the table's own event time such as `submitted_at` or `paused_at`), and by primary key descending when the table has none. The answer stays a JSON array of rows, so the cursor is the last row's `id` rather than a token returned beside the rows.

**Visibility**: Internal tools are visible **only to clients connected with the admin role**. Member and viewer roles see an empty internal-tools section in `tools/list` regardless of `MCP_EXPOSE_INTERNALS`.

**Hardcoded denylist**: Each registry entry carries a `denylistFields` array of column names that must NEVER appear in tool results. This is enforced at the tool-handler layer (post-query, pre-serialize) regardless of role:

| pgSchema | Table                          | Denylist                                                                                         |
| -------- | ------------------------------ | ------------------------------------------------------------------------------------------------ |
| `auth`   | `session`                      | `token`, `ipAddress`, `userAgent`                                                                |
| `auth`   | `account`                      | `accessToken`, `refreshToken`, `idToken`, `password`                                             |
| `auth`   | `verification`                 | `value` (OTP codes)                                                                              |
| `auth`   | `two_factor`                   | `secret`, `backupCodes`                                                                          |
| `auth`   | `organization`                 | `metadata`                                                                                       |
| `system` | `webhook_configs`              | `secret`                                                                                         |
| `system` | `file_storage_bytea`           | `data` (raw bytes)                                                                               |
| `system` | `ai_messages`                  | `embeddings`                                                                                     |
| `system` | `share_links`                  | `passwordHash`                                                                                   |
| `system` | `form_submissions`             | `shareToken`, `ipAddress`, `submitterIpHash`, `userAgent`, `data`, `submittedData`, `guestEmail` |
| `system` | `automation_approval_requests` | `actionPayload`                                                                                  |
| `system` | `links`                        | `passwordHash`                                                                                   |

**Never registered**: `system.connection_tokens` and `system.connection_app_tokens`. They hold OAuth access and refresh tokens; no tool reads them, with or without a denylist. Connections are read through the admin read tools, which never carry a token.

**Registered without a denylist**: `system.automation_pauses` carries no secret column.

**Bodies are not raw-readable.** A form submission's body (`data`, or `submittedData` for a share-link submission) and its guest email are read only through `{appName}_admin_form_submission_read` with `reveal`, under the admin route's own rule and its critical reveal event. An approval request's `actionPayload` — the field values of a write an agent proposed — is answered by no read at all. The raw tools answer the rest of each row.

**Reserved prefixes**: User-defined tables in `app.tables[]` cannot use `auth_` or `system_` prefixes. Cross-validation (`isReservedInternalPrefix`) blocks the schema at decode time so a user-defined table never silently shadows the auto-generated tool.

### Configuration Example

```bash
# Default: admin sees all internal tables; member/viewer do not.
MCP_ENABLED=true
MCP_EXPOSE_INTERNALS=true   # default

# Lockdown: admin sees only the app's own table and automation tools; no internals at all.
MCP_ENABLED=true
MCP_EXPOSE_INTERNALS=false
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                       | Status |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-INTERNALS-001          | When `MCP_EXPOSE_INTERNALS=true`, `tools/list` for an admin client includes `{app}_auth_user_list` and `{app}_auth_user_read`                                                                                                                                                                   | ✅     |
| APP-AI-MCP-INTERNALS-002          | When `MCP_EXPOSE_INTERNALS=true`, `tools/list` for an admin client includes `{app}_system_activity_logs_list`                                                                                                                                                                                   | ✅     |
| APP-AI-MCP-INTERNALS-003          | When `MCP_EXPOSE_INTERNALS=false`, `tools/list` does NOT include any `{app}_auth_*` or `{app}_system_*` tool                                                                                                                                                                                    | ✅     |
| APP-AI-MCP-INTERNALS-004          | A member-role client never sees `{app}_auth_*` or `{app}_system_*` tools in `tools/list`, even when `MCP_EXPOSE_INTERNALS=true`                                                                                                                                                                 | ✅     |
| APP-AI-MCP-INTERNALS-005          | A viewer-role client never sees `{app}_auth_*` or `{app}_system_*` tools in `tools/list`                                                                                                                                                                                                        | ✅     |
| APP-AI-MCP-INTERNALS-006          | Internal tables expose ONLY `list` and `read` operations: no `create`, `update`, or `delete` tools are generated                                                                                                                                                                                | ✅     |
| APP-AI-MCP-INTERNALS-007          | `tools/call` for `{app}_auth_account_list` returns rows that do NOT contain `accessToken`, `refreshToken`, `idToken`, `password`                                                                                                                                                                | ✅     |
| APP-AI-MCP-INTERNALS-008          | `tools/call` for `{app}_auth_session_list` returns rows that do NOT contain `token`, `ipAddress`, `userAgent`                                                                                                                                                                                   | ✅     |
| APP-AI-MCP-INTERNALS-009          | `tools/call` for `{app}_system_webhook_configs_list` returns rows that do NOT contain `secret`                                                                                                                                                                                                  | ✅     |
| APP-AI-MCP-INTERNALS-010          | A user-defined table named `auth_users` causes schema decode to fail with a reserved-prefix validation error                                                                                                                                                                                    | ✅     |
| APP-AI-MCP-INTERNALS-011          | The reserved prefix is judged on the name a table is stored under: `System Activity Logs` (stored as `system_activity_logs`) and `Auth User` (stored as `auth_user`) fail schema decode with the reserved-prefix error naming the stored name                                                   | ✅     |
| APP-AI-MCP-INTERNALS-012          | Every internal list tool an admin sees answers its rows (the migration history, the migration log and the schema checksum included) on both engines                                                                                                                                             | ✅     |
| APP-AI-MCP-INTERNALS-REGRESSION-2 | An admin reads every internal table the MCP server offers, migrations included, on either engine (regression)                                                                                                                                                                                   | [x]    |
| APP-AI-MCP-INTERNALS-013          | An admin call to an internal list or read tool writes one tool-call ledger row naming the tool and the admin role                                                                                                                                                                               | ✅     |
| APP-AI-MCP-INTERNALS-014          | Reading the tool-call ledger through its own list tool adds no row to it, while the internal read just before it did                                                                                                                                                                            | ✅     |
| APP-AI-MCP-INTERNALS-REGRESSION-3 | Internal reads by an admin are recorded in the tool-call ledger, and reading the ledger does not grow it (regression)                                                                                                                                                                           | [x]    |
| APP-AI-MCP-INTERNALS-015          | An internal list answers newest-first by the table time column: four runs, the second backdated three hours, answer last, third, first, second                                                                                                                                                  | ✅     |
| APP-AI-MCP-INTERNALS-016          | An internal table with no time column (two-factor enrolments) lists by primary key descending, and refuses `since` as invalid params rather than ignoring it                                                                                                                                    | ✅     |
| APP-AI-MCP-INTERNALS-017          | `since` keeps the rows at or after an ISO instant, still newest-first; a value that is not an instant is refused as invalid params                                                                                                                                                              | ✅     |
| APP-AI-MCP-INTERNALS-018          | `where` keeps the rows equal on a named column, and composes with `since`: "failed runs in the last hour" answers the one recent failure                                                                                                                                                        | ✅     |
| APP-AI-MCP-INTERNALS-019          | `where` on a denylisted column (the session `token` or `ipAddress`) is refused with exactly the message an unknown column gets, whether or not the value matches a row, and echoes neither the value nor SQL                                                                                    | ✅     |
| APP-AI-MCP-INTERNALS-020          | `after`, the id of the last row of the previous page, continues the same order without overlap or gap, composes with `where`, and the page after the last answers empty                                                                                                                         | ✅     |
| APP-AI-MCP-INTERNALS-021          | Approval requests, automation pauses, form submissions and links each get exactly a list and a read tool for an admin, and each list answers rows; no tool reads a connection token table                                                                                                       | ✅     |
| APP-AI-MCP-INTERNALS-022          | A form submission is listed with its form name and status but without its share token, IP address, IP hash or user agent, under either spelling of the key                                                                                                                                      | ✅     |
| APP-AI-MCP-INTERNALS-023          | A link is listed with its slug and destination but without its password hash                                                                                                                                                                                                                    | ✅     |
| APP-AI-MCP-INTERNALS-024          | The raw automation-runs list advertises `limit`, `since`, `where` and `after`, and its description names `{app}_admin_automation_runs_list` as the preferred tool                                                                                                                               | ✅     |
| APP-AI-MCP-INTERNALS-REGRESSION-4 | An admin reads internal tables newest first, filtered and paged, the four added tables included and their secrets withheld (regression)                                                                                                                                                         | [x]    |
| APP-AI-MCP-INTERNALS-025          | With `MCP_EXPOSE_INTERNALS=false`, an admin calling an internal tool or the tool-call ledger tool by its exact name is refused with the same error a member gets, and answers no row                                                                                                            | ✅     |
| APP-AI-MCP-INTERNALS-026          | On SQLite too, an internal list answers newest first, `since` keeps the last hour and `after` pages without overlap or gap                                                                                                                                                                      | ✅     |
| APP-AI-MCP-INTERNALS-REGRESSION-5 | Internal tools refuse by name when they are not exposed, and list in order on SQLite too (regression)                                                                                                                                                                                           | [x]    |
| APP-AI-MCP-INTERNALS-027          | A `where` value its column cannot hold is refused as invalid params on both engines, with one message that repeats neither the value nor the column                                                                                                                                             | ✅     |
| APP-AI-MCP-INTERNALS-REGRESSION-6 | A mistyped `where` value is refused as invalid params on both engines (regression)                                                                                                                                                                                                              | [x]    |
| APP-AI-MCP-INTERNALS-028          | On SQLite too, a `where` on a time column takes an ISO 8601 instant (with its zone) and answers the rows at that instant; a zone-less date-time or a number is refused like any value its column cannot hold                                                                                    | ✅     |
| APP-AI-MCP-INTERNALS-REGRESSION-7 | A `where` on a time column takes the same ISO instant on both engines (regression)                                                                                                                                                                                                              | [x]    |
| APP-AI-MCP-INTERNALS-029          | On SQLite, a raw list and a raw read answer every time column as an ISO 8601 instant in UTC (ending in `Z`), the shape PostgreSQL answers, instead of epoch milliseconds; a duration and a flag stored as `0`/`1` stay numbers                                                                  | ✅     |
| APP-AI-MCP-INTERNALS-030          | On SQLite, a time value copied from a listed row and pasted unchanged into `where` answers that row                                                                                                                                                                                             | ✅     |
| APP-AI-MCP-INTERNALS-031          | On SQLite, the tool-call ledger list answers its creation time as an ISO 8601 instant in UTC that round-trips through its own `where`, and its latency as a number                                                                                                                              | ✅     |
| APP-AI-MCP-INTERNALS-032          | On PostgreSQL too, a time value copied from a listed row and pasted unchanged into `where` answers that row, although the column holds microseconds the answer does not show                                                                                                                    | ✅     |
| APP-AI-MCP-INTERNALS-REGRESSION-8 | A time value an internal list answers can be pasted into `where`, on both engines (regression)                                                                                                                                                                                                  | [x]    |
| APP-AI-MCP-INTERNALS-033          | A form submission's body, its share-link body and its guest email are answered by neither the raw submissions list nor the raw read, and `where` on any of them is refused exactly as an unknown column is, whatever the value                                                                  | ✅     |
| APP-AI-MCP-INTERNALS-034          | An approval request is listed and read without the payload of the write the agent proposed, and `where` on it is refused exactly as an unknown column is                                                                                                                                        | ✅     |
| APP-AI-MCP-INTERNALS-035          | Under the default `audience-only` analytics profile, an admin is offered no `system_analytics_events` list or read tool and a call to either by name answers no row; under `profile: full` both are offered                                                                                     | ✅     |
| APP-AI-MCP-INTERNALS-036          | The raw run list and read answer a run's trigger data as the admin run read does, on both engines: a value held under a write-only field name and a credential header are masked, and the rest of the event stays                                                                               | ✅     |
| APP-AI-MCP-INTERNALS-037          | On SQLite too, `where` on a run's trigger data is refused as a value its column cannot hold, as it is on PostgreSQL, while `where` on another column still answers the run                                                                                                                      | ✅     |
| APP-AI-MCP-INTERNALS-038          | The file bytes kept in the database are answered by neither the raw bytea list nor its read, and `where` on them is refused exactly as an unknown column is                                                                                                                                     | ✅     |
| APP-AI-MCP-INTERNALS-039          | The raw `{app}_system_ai_messages_list` and `_read` tools answer a message without its text, its parts or its tool calls, and a `where` on any of them is refused exactly as one on an unknown column. An admin reads a transcript through the admin conversation read, which records each read | ✅     |
| APP-AI-MCP-INTERNALS-040          | A `where` on the error of a run or of a step answers no row when the error it matches is shown with `***`, so a right guess of a password is answered as a wrong one is; a `where` on another column still answers the row, its error read with `***`                                           | ✅     |
| APP-AI-MCP-INTERNALS-REGRESSION-9 | A submission body and a proposed agent write are never raw-readable (regression)                                                                                                                                                                                                                | [x]    |

### File bytes stay out of the raw tools (APP-AI-MCP-INTERNALS-038)

The registry entry for `system.file_storage_bytea` withholds `content`, the column that holds the bytes, and `where` on it is refused like any other withheld column. A unit guard (`src/infrastructure/database/drizzle/internal-table-denylist-columns.test.ts`) holds every registry entry to a real PostgreSQL table and every withheld name to one of its columns, so a renamed or misspelt column fails the build instead of stripping nothing.

### Run trigger data reads the same everywhere (APP-AI-MCP-INTERNALS-036, -037)

A run's trigger data is answered with the same masks on the raw tools as on the admin run read: a value held under the name of a write-only field, and a credential header the trigger's `auth` names, read as `***`, whatever the run's history level. The rest of the event stays, so the spec carries a positive control. A filter on the column is refused on both engines, since it would otherwise answer whether a guessed event matches.

### Bodies stay behind the reveal (APP-AI-MCP-INTERNALS-033, -034)

A form submission's body is read through the admin read, under `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED` and with a critical audit event (DEC-312). -033 asserts the body is withheld in the raw list and the raw read, for both submission shapes (`data` for a form, `submitted_data` for a share link) and for `guest_email`. Each is also refused in `where`, with the unknown-column message (-019). The spec carries a positive control: the same row answers its form name and status, so a list that answers nothing cannot pass.

-034 is the same rule for `system.automation_approval_requests.action_payload`, the field values of a record write an agent proposed. The raw tools answer the request — agent, status, approver, timings — without it. The approval `message` is answered: it is written to be shown to the approver.

### Refused by name, typed filters, and SQLite (APP-AI-MCP-INTERNALS-025 to -032)

-025 holds the call-time gate: with `MCP_EXPOSE_INTERNALS=false` a call by name is refused, the tool-call ledger tool included, with the very error a member gets on a server that exposes them, so the switch cannot be told apart from a role. The spec boots twice: internals on, where the admin's reads are the positive control and the member's refusals the reference, then off.

-026 runs the four-run story of -015, -017 and -020 on SQLite, the zero-config default, where the time column is epoch milliseconds rather than `timestamptz`. The seed differs from the PostgreSQL one only in the backdating statement.

-027: a `where` value whose type does not fit its column — a word on a boolean, a phrase on a timestamp — is the caller's mistake, so both engines refuse it as invalid params, before any SQL runs, with one constant message (DEC-298).

-028: a time column is `timestamptz` on PostgreSQL and epoch milliseconds in an integer column on SQLite. A `where` on it takes the ISO 8601 instant on both engines, converted to the stored milliseconds on SQLite before it is bound; a zone-less date-time, the raw milliseconds and their numeric text are refused with -027's message. A SQLite column counts as a time column when the table's own schema declares it a timestamp — `created_at`, but also `started_at` on a run — and not merely because it is an integer: `duration_ms` takes a number. The spec reads the stale run's instant back, matches it in UTC and in `+02:00`, and misses it one millisecond later, so a filter that is ignored or compared as text fails.

-029 to -032 are the round trip (DEC-298): a time copied from a row can be pasted into `where`. On SQLite a raw list, a raw read and the tool-call ledger list answer every time column as the ISO 8601 instant in UTC, ending in `Z`, the shape PostgreSQL answers. Only time columns are converted: `duration_ms`, `latency_ms` and a flag stored as `0`/`1` (`started_by_hand`, `email_verified`) stay numbers. -029 compares each answered time with the stored milliseconds, in a list and a read and on an auth table; -030 and -031 paste an answered value back into `where` and expect the row. -032 is the same round trip on PostgreSQL, where a `timestamptz` holds microseconds and the answer shows milliseconds: the comparison is made at the answer's millisecond precision.

### Ordered, filtered and paged lists (APP-AI-MCP-INTERNALS-015 to -024)

The raw `_list` tools answer newest first and take `since`, `where` and `after` (DEC-314). The run seed is real (webhook-started runs) and backdates the second run, so a list that is merely unordered fails -015 whichever way the engine scans.

The cursor is `after: <id of the last row>` rather than an opaque token returned beside the rows, and the answer is a bare JSON array, which -012 and every client rely on. The same reasoning keeps `has_more` out: a page shorter than `limit`, or an empty one, is the end.

-019: the denylist governs filters as well as results. The refusal is word for word the unknown-column refusal, whatever the value.

### An error that hides a password is not confirmed (APP-AI-MCP-INTERNALS-040)

The error of a run is a column to filter on: finding the runs that failed with one sentence is what the filter is for. A password in a stored error is shown as `***`, and a filter that matches what is stored answers no row for it (DEC-2084 point 11). The filter compares whole values; the beginning of one matches nothing.

### Internal reads are audited (APP-AI-MCP-INTERNALS-013, -014)

Every read an admin makes over MCP is audited (DEC-291). An internal list or
read call writes its row in the tool-call ledger (`system.ai_tool_calls`) like
any tool call, under `MCP_AUDIT_ENABLED`.
The row records the call, never the rows it answered (DEC-312): its `output` is
the answer's size and its `input` keeps only number and boolean values — see
`server-audit.md`, `APP-AI-MCP-AUDIT-016`..`-018`.
One tool stays out: the ledger's own list tool, so that reading the trail does
not grow it. -014 carries a positive control (the internal read just before it
must have written its row) so it cannot pass on a server that audits nothing.

### Every internal tool answers (APP-AI-MCP-INTERNALS-012)

Every internal list tool answers a list of rows, the migration history, the migration log and the schema checksum included, on both engines. The spec finds those three by the end of their name, so it holds whichever tool names they keep.

### E2E Spec File

- `specs/ai/mcp/server-internals.spec.ts`

### Implementation References

- **Registry**: `src/domain/models/app/tables/internal-tables.ts`
- **Cross-Validation**: `src/domain/models/app/tables/reserved-prefix-validation.ts` (`validateNoReservedTablePrefixes`)
- **Auth Schema**: `src/infrastructure/auth/better-auth/schema.ts`
- **System Schema**: `src/infrastructure/database/drizzle/schema/`
- **Decision**: DEC-022 (MCP server availability via env vars), DEC-291 (admin reads over MCP), DEC-314 (ordered, filtered and paged internal lists), DEC-298 (typed `where` values and the ledger list's arguments), DEC-312 (bodies withheld from the raw tools and from the ledger)
- **AI messages (APP-AI-MCP-INTERNALS-039), DEC-1713 point 6**: the `system.ai_messages` entry of `src/domain/models/app/tables/internal-tables.ts` withholds the text, the parts and the tool calls (`content`, `parts`, `toolCalls`), so the raw list, the raw read and a `where` on them behave as for the other withheld columns.
