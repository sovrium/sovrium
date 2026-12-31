# Audit Logging of MCP Tool Calls

> **Feature Area**: AI - MCP - Server (Audit)
> **Schema**: `src/domain/models/process-env/mcp.ts` (`auditEnabled`) + `system.ai_tool_calls` table
> **E2E Spec**: `specs/ai/mcp/server-audit.spec.ts`

## US-AI-MCP-SERVER-AUDIT: Log every MCP tool call to a queryable audit table

**As a** Sovrium operator,
**I want to** record every MCP tool call (tool name, input args, output result, error, latency, role) to the platform's audit table,
**so that** I can answer compliance questions ("which AI client deleted records last week?"), debug AI-driven workflows, and bill or rate-limit by historical usage.

### How It Works

When `MCP_AUDIT_ENABLED=true` (default), every successful or failed `tools/call` is written to the `system.ai_tool_calls` table. The schema captures:

| Column          | Description                                                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`            | UUID                                                                                                                                                                                        |
| `tool_name`     | The exact tool name (`crm_contacts_list`, `crm_automation_send_invoice`, …)                                                                                                                 |
| `caller_role`   | The connecting role (admin/member/viewer)                                                                                                                                                   |
| `caller_id`     | `auth.user.id` of the caller — an API key resolves to its owner, an OAuth access token to its subject. Every MCP caller has a user identity                                                 |
| `caller_type`   | `'oauth'` (a resolved Better Auth subject) or `'token'` (fail-closed default for a caller the auth gate admitted without a subject)                                                         |
| `input`         | JSONB on Postgres / TEXT-mode JSON on SQLite — the `tools/call` `params.arguments` payload; for an admin read or internal tool, its argument names with only number and boolean values kept |
| `output`        | JSONB on Postgres / TEXT-mode JSON on SQLite — the engine response; for an admin read or internal tool, only `{ "withheld": true, "bytes": N }`                                             |
| `error_message` | Text — error message when the call failed                                                                                                                                                   |
| `error_code`    | Integer — the JSON-RPC error code when the call failed                                                                                                                                      |
| `latency_ms`    | Integer — wall-clock duration                                                                                                                                                               |
| `transport`     | Text — hard-coded `'streamable-http'`; the stdio transport is not audited                                                                                                                   |
| `session_id`    | Text, nullable — never written by the audit path                                                                                                                                            |
| `request_id`    | Text, nullable — never written by the audit path                                                                                                                                            |
| `created_at`    | Timestamp (`timestamptz` on Postgres, `integer` epoch-ms on SQLite)                                                                                                                         |

**Dialect note**: the ledger is `system.ai_tool_calls` on PostgreSQL and the
flat `system_ai_tool_calls` on SQLite (which has no schema concept). Any
hand-written SQL against it must go through `systemTableRef()` and
`executeRaw()` — see DEC-096.

**The ledger keeps no copy of an admin or internal read (DEC-312).** For a call to an `{app}_admin_*` tool or an `{app}_auth_*` / `{app}_system_*` internal tool, the row records the call, not what it answered: `output` is `{ "withheld": true, "bytes": N }`, `N` being the UTF-8 byte length of the text the tool answered, and `input` keeps every argument name but only the number and boolean values (`limit`, `reveal`); every other value is written as `"[withheld]"`. Those tools answer revealed submission bodies, form exports, the people directory and raw `auth` rows, and the ledger holds no second copy of them. The withholding happens when the row is written, whatever `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED` says. A `{app}_{table}_*` call keeps its arguments and answer: that answer has already passed the table's permissions and field exposure.

**Erasure removes a person's own calls.** When an account is erased, every ledger row the person made as an MCP caller is deleted.

**`tools/list` calls are NOT audited** — only `tools/call` invocations. Listing tools is read-only metadata exchange and would generate unbounded log volume during client connection handshakes.

**Disabling**: `MCP_AUDIT_ENABLED=false` is permitted but strongly discouraged. The platform emits a startup warning when audit is disabled.

**Cross-references**:

- The audit table is exposed read-only to admins via `{app}_system_ai_tool_calls_list` (`server-internals.md`).
- The activity stream includes a corresponding entry tagged `actor.type='mcp'` for cross-feature timeline views.

### Configuration Example

```bash
# Default: every tool call is logged
MCP_ENABLED=true

# Compliance edge cases only — disable with explicit operator intent
MCP_AUDIT_ENABLED=false
```

### Acceptance Criteria

| Spec ID                                                                         | Criterion                                                                                                                                                                                                                                                                                                           | Status |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-AUDIT-001                                                            | Default `MCP_AUDIT_ENABLED` resolves to `true` when unset                                                                                                                                                                                                                                                           | ✅     |
| APP-AI-MCP-AUDIT-002                                                            | A successful `tools/call` writes one row to `system.ai_tool_calls` with the matching `tool_name`, `input`, `output`                                                                                                                                                                                                 | ✅     |
| APP-AI-MCP-AUDIT-003                                                            | A failed `tools/call` writes one row with `error_message` populated and `output` null                                                                                                                                                                                                                               | ✅     |
| APP-AI-MCP-AUDIT-004                                                            | The audit row's `caller_role` matches the connecting credential's role (admin/member/viewer)                                                                                                                                                                                                                        | ✅     |
| APP-AI-MCP-AUDIT-005                                                            | The audit row's `latency_ms` is a positive integer reflecting wall-clock duration of the tool call                                                                                                                                                                                                                  | ✅     |
| APP-AI-MCP-AUDIT-006                                                            | `tools/list` calls do NOT write rows to `system.ai_tool_calls`                                                                                                                                                                                                                                                      | ✅     |
| APP-AI-MCP-AUDIT-007                                                            | With `MCP_AUDIT_ENABLED=false`, no rows are written to `system.ai_tool_calls` for any `tools/call`                                                                                                                                                                                                                  | ✅     |
| APP-AI-MCP-AUDIT-008                                                            | An admin client can query `system.ai_tool_calls` via `{app}_system_ai_tool_calls_list` and observe their own audit rows                                                                                                                                                                                             | ✅     |
| APP-AI-MCP-AUDIT-009                                                            | A successful `tools/call` persists an audit row on **both** dialects, carrying `tool_name`, `caller_role` and a positive `latency_ms`                                                                                                                                                                               | ✅     |
| APP-AI-MCP-AUDIT-010                                                            | The admin audit-list tool reads the trail back on **both** dialects                                                                                                                                                                                                                                                 | ✅     |
| APP-AI-MCP-AUDIT-011                                                            | The audit-list tool is served by the audit-list handler, not by the generic internals dispatcher                                                                                                                                                                                                                    | ✅     |
| APP-AI-MCP-AUDIT-012                                                            | When the ledger store fails, `{app}_system_ai_tool_calls_list` answers one fixed internal error that names no table, column or query                                                                                                                                                                                | ✅     |
| APP-AI-MCP-AUDIT-013                                                            | `{app}_system_ai_tool_calls_list` advertises `limit`, `since`, `where` and `after`; `where` keeps the calls of one tool and `since` drops the older ones                                                                                                                                                            | ✅     |
| APP-AI-MCP-AUDIT-014                                                            | `where` on `session_id` or `request_id` is refused with exactly the message an unknown column gets, whether or not the value is on a row                                                                                                                                                                            | ✅     |
| APP-AI-MCP-AUDIT-015                                                            | `after`, the id of the last row of the previous page, pages the ledger newest first without overlap or gap                                                                                                                                                                                                          | ✅     |
| APP-AI-MCP-AUDIT-016                                                            | After an admin reveals a submission body and exports a form's submissions over MCP, the ledger row of each records its size but neither the body nor the CSV, nor the form or submission named in its arguments, in the database and through the ledger list tool                                                   | ✅     |
| APP-AI-MCP-AUDIT-017                                                            | After an admin lists and reads people through the raw internal user tools with a filter on an email address, the ledger rows keep `limit` and the filter's name but no address, name or id, and no row of the answer                                                                                                | ✅     |
| APP-AI-MCP-AUDIT-018                                                            | When a member who called MCP tools has their account erased, every ledger row of their calls is gone, and the admin's reads about them that remain name them nowhere                                                                                                                                                | ✅     |
| APP-AI-MCP-AUDIT-019                                                            | A create or update tool that sets a write-only field keeps that field in the ledger with `"***"` in place of its value, as the record history does; the other arguments are kept as sent. An admin reading the ledger through MCP never sees the value                                                              | ✅     |
| APP-AI-MCP-AUDIT-020                                                            | When a record is deleted for good, every ledger row of a call that named it or answered it (its creation, a read, an update, a list it appeared in) keeps neither input nor output, while its tool, caller and time stay; the calls about other records alone keep what they recorded                               | ✅     |
| APP-AI-MCP-AUDIT-021                                                            | The daily retention sweep removes the ledger rows older than one year, the window the activity log keeps, and leaves the younger rows whole                                                                                                                                                                         | ✅     |
| APP-AI-MCP-AUDIT-022                                                            | A record deleted for good while the ledger row of a call about it is still being written leaves no value in that row either, whichever of the two finishes first                                                                                                                                                    | ✅     |
| APP-AI-MCP-AUDIT-023                                                            | When a delete for good takes other records with it, the calls about those records lose their input and output too, even when those records were loaded without activity entries                                                                                                                                     | ✅     |
| APP-AI-MCP-AUDIT-024                                                            | A call whose answer showed a linked record loses its input and output once that linked record is deleted for good, even when the record the call was about stays                                                                                                                                                    | ✅     |
| APP-AI-MCP-AUDIT-025                                                            | A tool call is answered within three seconds while a delete for good of the record it is about is still running; the delete still succeeds, and the call's row keeps no value of that record                                                                                                                        | ✅     |
| APP-AI-MCP-AUDIT-026                                                            | A call to the tool of an automation that opens an account keeps `"***"` in the ledger for the password, in its arguments and in its answer; a call to a tool the app does not have keeps the names of its arguments and none of their values; the ledger is read with `"***"` there whichever version wrote the row | ✅     |
| APP-AI-MCP-AUDIT-027                                                            | A ledger row, whichever version wrote it, for the tool of an automation that takes the password under a name of its own is read with `"***"` for every text of its arguments, an email address excepted; a `where` on its error message answers a right guess of the password as it answers a wrong one             | ✅     |
| APP-AI-MCP-AUDIT-028                                                            | A logged call to a tool the app does not have is read, whichever version logged it, with the names of its arguments and `"***"` for each value, by the ledger's list and by its read tool; a call to a tool of a table reads as it was logged                                                                       | ✅     |
| APP-AI-MCP-AUDIT-REGRESSION-2                                                   | The ledger records admin and internal reads without their answers or argument values, and forgets an erased caller (regression)                                                                                                                                                                                     | ✅     |
| The ledger is written through the ledger repository on both dialects (DEC-096). |

### The ledger list tool (APP-AI-MCP-AUDIT-012 to -015)

On a store failure the tool answers words of its own and never the database's (-012). The spec breaks the store twice (a projected column dropped, then the table renamed away) and requires the same words both times, none of them the database's.

The list takes `since`, `where` and `after` beside `limit`, as every other raw list does (`server-internals.md`), with the same refusals (DEC-298, -013 to -015). Its answer keeps an explicit column projection: `session_id` and `request_id` stay out of it, and a `where` naming one gets the unknown-column refusal.

### What the ledger keeps of an admin or internal read (APP-AI-MCP-AUDIT-016 to -018)

Admin and internal reads are audited, and the ledger row of each records the call without its answer (DEC-312).

-016 reveals a submission body (body capture allowed) and exports the form, checks the answers carry the body and the e-mail addresses, then reads both ledger rows twice, from the database and through the ledger list tool: the size matches the answer's byte length, and no message text, address, form name or submission id appears; `reveal: true` stays, so the trail still says a body was revealed.

-017 is the internals side and the `input` rule: `where: { email: … }` on the raw user list. The filter's name stays, its value goes, and the user rows the tool answered are not in the ledger.

-018 is erasure: the sweep removes the rows of the person's own MCP calls, matched by the caller type the writer records. The rows are written by real calls, and the spec counts the member's rows before the erasure.

### What the ledger forgets (APP-AI-MCP-AUDIT-020 and -021)

A `{app}_{table}_*` call keeps its arguments and answer while its record lives (DEC-1804). -020: once a record is deleted for good, every call whose input named it or whose answer carried it (its creation, a read, an update, a list it appeared in) loses its `input` and `output`; `tool_name`, `caller_*` and `created_at` stay. A record sent to the trash keeps its calls. -021: the daily retention sweep that keeps the activity log to one year removes ledger rows past one year too; there is no setting for the window. -022: a ledger row written while the same record is being deleted for good keeps no value either. The bare id a call named is not a value to clear: a delete call's row keeps `{ id }`, as an activity entry keeps the record it names, and loses it only with the rest of the record's calls once that record is deleted for good. Calls logged before the release that lists each call's records are cleared once, by the upgrade (CLI-MIGRATE-040), since no later delete can find them.

### No password of an account (APP-AI-MCP-AUDIT-026 to -028)

An automation is a tool, and one that opens accounts is sent their passwords. The row keeps what was asked and answered with `"***"` for the password, as the run history does (`create-user.md`; DEC-2084 point 10). Nothing declares the arguments of a tool the app does not have, so none of their values is kept.

Rows an earlier version kept are read under the same rule (`-027`, `-028`). For the tool of an automation, every text of the arguments reads `"***"`, an email address excepted, and a filter on the error message answers a right guess as it answers a wrong one. For a call to a tool the app does not have, each argument's name reads with `"***"`, whatever its type: the row's own error code, `-32601`, says it is such a call, unless its name is a tool of a table the app has. A call that ran is never one of them, so a call to a table since removed reads as it was logged. Nothing stored is rewritten. Both `{app}_system_ai_tool_calls_list` and `_read` read through `ledgerRowAsRead` (`src/presentation/api/mcp/ledger-passwords.ts`).

### E2E Spec File

- `specs/ai/mcp/server-audit.spec.ts`

### Implementation References

- **Env Schema**: `src/domain/models/process-env/mcp.ts` (`auditEnabled`)
- **Audit Table**: `src/infrastructure/database/drizzle/schema/ai.ts` (`aiToolCalls`),
  mirrored at `src/infrastructure/database/drizzle/schema-sqlite/ai.ts`
- **Dialect Helpers**: `src/infrastructure/database/sql/dialect-sql.ts` (`systemTableRef`),
  `src/infrastructure/database/sql/dialect-execute.ts` (`executeRaw`)
- **Resolver Ordering**: `src/presentation/api/mcp/routes.ts` (`dispatchToolsCall`)
- **Decision**: DEC-022 (MCP server availability via env vars), DEC-096 (the ledger on both dialects), DEC-298 (the ledger list's arguments), DEC-312 (what the ledger keeps of an admin or internal read, and erasure of a caller's rows)
- **No write-only value in the ledger (APP-AI-MCP-AUDIT-019), DEC-1714 point 1**: before `insertAuditRow`, `auditedToolsCallDispatch` (`src/presentation/api/mcp/audit.ts`) replaces every string held under the name of a field the app declares `writeOnly`, at any depth of the arguments and of the answer, with `WRITE_ONLY_MASK` (`"***"`, `src/domain/models/app/tables/write-only-field-service.ts`), or `""` when the value is empty. The run history applies the same rule (`writeOnlyValuesIn`, `src/application/use-cases/automations/run/write-only-values.ts`), and so does the activity log (`APP-TABLES-WRITE-ONLY-010`).
