# Admin Reads over MCP (Read-Only Parity with the Admin API)

> **Feature Area**: AI - MCP - Server (Admin reads)
> **Schema**: `src/domain/models/api/admin/automations/runs-list.ts` + `src/domain/models/api/admin/automations/overview.ts` + `src/domain/models/api/admin/automations/pause.ts` (wire contracts reused as-is) + `src/domain/models/api/admin/mcp/tools.ts` (`admin` category)
> **E2E Spec**: `specs/ai/mcp/server-admin-reads.spec.ts`

## US-AI-MCP-SERVER-ADMIN-READS: Read what the admin API reads, through MCP, as an admin

**As a** developer or operator connecting my AI assistant to Sovrium with an admin credential,
**I want to** ask it the questions the operator console answers — "which automation runs failed in the last hour, and what did each step log?" — through MCP tools that read exactly what the admin API reads,
**so that** I can investigate an incident from my assistant without a database client, without a second, weaker copy of the admin read path, and with every read leaving the same audit trail an admin read over HTTP leaves.

### What these tools add

The raw internals tools (`server-internals.md`) read `system.automation_runs` as a plain table. These tools answer the question an operator asks — "which runs failed in the last hour, and what did each step log?" — by running the same use-cases and the same wire schemas as the admin HTTP routes, and they leave the audit trail those routes leave.

They are **read-only**: no admin action (retry, pause, resume, approve, reject) is reachable through them, and nothing here touches configuration (ADR-022).

### How It Works

**Tool family** — four automation tools, compiled from the app's name alone, so no configuration can add, remove or rename one:

| Tool                               | Mirrors                                  | Arguments                                                                                            |
| ---------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `{app}_admin_automation_runs_list` | `GET /api/admin/automations/runs`        | `status`, `automationName`, `automationId`, `from`, `to`, `q`, `limit` (1–200, default 50), `cursor` |
| `{app}_admin_automation_run_read`  | `GET /api/admin/automations/runs/:runId` | `runId`                                                                                              |
| `{app}_admin_automations_overview` | `GET /api/admin/automations/overview`    | `period` (`24h` default, `7d`, `30d`)                                                                |
| `{app}_admin_automations_catalog`  | `GET /api/admin/automations`             | none                                                                                                 |

**Same read, same shape.** Each tool's text content is the JSON body the mirrored route returns, and it decodes against that route's wire schema (`automationsRunsListResponseSchema`, `automationsRunsDetailWithStepsResponseSchema`, `automationsOverviewResponseSchema`, `automationsCatalogResponseSchema`). The list is newest-first, a page is a page of matches, and `nextCursor` is `null` on the last page. `from` later than `to` is refused as invalid arguments before any read, as the route refuses it `400`.

**Not found is one answer.** An unknown run id and a malformed one get the same not-found tool error, mirroring the route's anti-enumeration `404` for both. Neither writes an admin audit event.

**Admin only, twice.** The tools are offered in `tools/list` only to an admin-tier credential, and a call by name from any other role is refused at call time — hiding is not the enforcement. Visibility is decided on the **exact tool names**, never on an `_admin_` infix, so a table of yours called `admin_notes` keeps ordinary data tools every role allowed to call them sees.

**Audited, twice.** A successful call writes the admin audit event the mirrored route writes — `automation.runs.list.queried` (one per call, not one per page), `automation.runs.detail.queried` naming the run, `automation.overview.queried` — attributed to the credential's owner. The catalog route writes no admin event, so the catalog tool writes none either: parity, not invention. Independently, every call — success or failure — writes its `system.ai_tool_calls` row like any MCP tool call, under `MCP_AUDIT_ENABLED`. The two are separate: turning off the MCP ledger does not silence the admin audit log.

**Erased values stay erased.** A run whose captured values were erased with a person's account (`valuesErasedAt` set) reads back marked, with its trigger data, step inputs, outputs, errors and logs gone, and a free-text search no longer matches the words it held. The tools read the stored run; nothing re-derives a value from anywhere else.

**Risk hints.** Every tool in the family carries `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`.

### Decisions settled by this story (DEC-291)

1. **Gating flag — reuse `MCP_EXPOSE_INTERNALS`, no new environment variable.** The admin read tools are the curated face of the same internal surface the raw internals tools expose: same audience (admin tier only), same default (on), same reason to turn it off (an MCP surface meant for business data only). `MCP_EXPOSE_INTERNALS=false` removes both families from `tools/list` and refuses both by name, admins included. A second switch would let an operator hide raw tables while exposing curated run history — a combination nobody has asked for, and one more variable to document and validate.
2. **Tool names — `{app}_admin_<area>_<verb>`, reserved by exact compiled name, refused at mount.** `auth_` and `system_` are reserved as table-name **prefixes** at schema decode, unconditionally. Reserving `admin_` the same way would refuse every existing table named `admin_*` on every instance, MCP or not, to protect names that collide only when such a table compiles into one of a handful of exact names. Every table compiles into tools (DEC-1741), so the mount-time comparison below reads every table. Instead the rule generalises the configuration-tool precedent (a table named `config` is refused when the MCP route mounts): when the route mounts, every user-tool name is compared with every admin-read tool name, and any coincidence refuses the boot naming the table — whatever `MCP_EXPOSE_INTERNALS` says, so flipping the flag never changes whether an instance boots. The comparison runs on the compiled name sets, so it covers every tool the other areas add without a list to maintain.
3. **The console listing — `admin` is a fourth category, answered only when asked for.** `GET /api/admin/mcp/tools` answers "what does this config expose". The admin read tools are not config exposure: they exist on every instance. So the default listing, its `total` and the per-category counts `/api/admin/instance` publishes stay config-derived (a config exposing nothing still answers an empty array and a zero), and `?category=admin` answers the admin read tools an admin client is offered — none when `MCP_EXPOSE_INTERNALS=false`.
4. **Audit parity is per route, not per tool.** A tool writes the admin event its mirrored route writes, and none where the route writes none (the catalog). Whether the catalog read should be audited is a question for the route, settled once for both surfaces.

### Configuration Example

```bash
# Default: an admin credential sees the admin read tools; member/viewer never do.
MCP_ENABLED=true
MCP_EXPOSE_INTERNALS=true   # default — gates the raw internals AND the admin read tools

# Business-data-only MCP surface: neither family is offered or callable, admins included.
MCP_EXPOSE_INTERNALS=false
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                               | Status |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-ADMIN-001        | An admin credential is offered `{app}_admin_automation_runs_list`, `{app}_admin_automation_run_read`, `{app}_admin_automations_overview` and `{app}_admin_automations_catalog`                                          | ✅     |
| APP-AI-MCP-ADMIN-002        | Every admin read tool is marked read-only, non-destructive and idempotent                                                                                                                                               | ✅     |
| APP-AI-MCP-ADMIN-003        | Asked for failed runs since an hour ago, the runs list answers exactly the recent failed runs, newest first, in the same shape as the admin runs endpoint                                                               | ✅     |
| APP-AI-MCP-ADMIN-004        | The runs list narrows by automation name and by automation id, and the two combine                                                                                                                                      | ✅     |
| APP-AI-MCP-ADMIN-005        | A free-text search matches a word that appears only in a run's failure message, and echoes the applied term                                                                                                             | ✅     |
| APP-AI-MCP-ADMIN-006        | `limit` and `cursor` page through the runs with no run repeated or skipped, and the last page answers no further cursor                                                                                                 | ✅     |
| APP-AI-MCP-ADMIN-007        | A `from` later than `to` is refused as invalid arguments, and writes no admin audit event                                                                                                                               | ✅     |
| APP-AI-MCP-ADMIN-008        | Reading one run answers the run with its steps in order, each step carrying the entries it logged, and an empty list for a step that logged nothing                                                                     | ✅     |
| APP-AI-MCP-ADMIN-009        | An unknown run id and a malformed one get the same not-found error, and neither writes an admin audit event                                                                                                             | ✅     |
| APP-AI-MCP-ADMIN-010        | The overview answers the period totals and a dense bucketed series in the same shape as the admin overview endpoint                                                                                                     | ✅     |
| APP-AI-MCP-ADMIN-011        | The catalog answers every declared automation in config order with its trigger type and operational state                                                                                                               | ✅     |
| APP-AI-MCP-ADMIN-012        | A member or viewer credential is not offered the admin read tools, and calling one by name is refused without a single run in the answer or an admin audit event                                                        | ✅     |
| APP-AI-MCP-ADMIN-013        | Each successful list, read and overview call writes exactly one admin audit event (the same action the admin endpoint writes), attributed to the credential owner; the catalog writes none, as its endpoint writes none | ✅     |
| APP-AI-MCP-ADMIN-014        | Each admin read tool call writes its tool-call ledger row with the admin role; with the ledger turned off it writes none, and the admin audit event is still written                                                    | ✅     |
| APP-AI-MCP-ADMIN-015        | A run whose captured values were erased reads back marked as erased, without the values, and a search no longer matches the words it held                                                                               | ✅     |
| APP-AI-MCP-ADMIN-016        | With `MCP_EXPOSE_INTERNALS=false` the admin read tools are neither offered nor callable, admins included                                                                                                                | ✅     |
| APP-AI-MCP-ADMIN-017        | A table whose tools would answer to an admin read tool name refuses the boot, naming the table                                                                                                                          | ✅     |
| APP-AI-MCP-ADMIN-018        | A table named `admin_notes` keeps ordinary data tools that a member is offered and may call                                                                                                                             | ✅     |
| APP-AI-MCP-ADMIN-019        | The console tools listing answers the four admin read tools under the `admin` category, and its default listing still counts only what the config exposes                                                               | ✅     |
| APP-AI-MCP-ADMIN-REGRESSION | An admin investigates failed runs end to end over MCP while member and viewer credentials see none of it (regression)                                                                                                   | ✅     |

### Every other admin read

The tool family reaches every admin read, one tool per admin read route, each running the route's own use-case, wire schema and audit event through a single registry of admin read operations that feeds both the HTTP routes and the MCP tools. The areas — people and access, agents, forms, buckets, links and connections, configuration and releases, the console overview, the design system — are specified and implemented in [server-admin-parity.md](server-admin-parity.md) (`US-AI-MCP-SERVER-ADMIN-PARITY-*`, DEC-292), and `scripts/drift/check-admin-mcp-parity-drift.ts` fails the build when an admin read route has no tool or a tool has no route.

Admin **actions** over MCP (retry, pause and resume, approve and reject, link toggles) are out of scope.

### E2E Spec File

- `specs/ai/mcp/server-admin-reads.spec.ts`

### Implementation References

- **Use-cases reused**: `src/application/use-cases/admin/automations-overview.ts` (`BuildAdminRunsList`, `BuildAdminRunDetail`, `BuildAutomationsOverview`, `encodeRunsCursor` / `decodeRunsCursor`), `src/application/use-cases/admin/automations-catalog.ts` (`BuildAutomationsCatalog`)
- **Wire contracts reused**: `src/domain/models/api/admin/automations/runs-list.ts`, `overview.ts`, `pause.ts`
- **Mirrored routes**: `src/presentation/api/admin/automations-routes.ts`
- **MCP dispatch**: `src/presentation/api/mcp/routes.ts` (`dispatchToolsCall`, `filterToolsForRole`), `src/presentation/api/mcp/internals.ts` (the model for the compile / resolve / handle trio), `src/presentation/api/mcp/audit.ts` (`auditedToolsCallDispatch`)
- **Audit actions**: `src/domain/models/api/admin/audit-log/action-catalog.ts`
- **Listing category**: `src/domain/models/api/admin/mcp/tools.ts`, `src/presentation/api/admin/openapi.ts`
- **Decision**: DEC-291 (flag, tool names, listing category, audit parity); DEC-022 (MCP server availability via env vars)
