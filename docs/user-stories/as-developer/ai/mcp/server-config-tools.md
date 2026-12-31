# Config Read Tools over MCP (`{app}_config_*`)

> **Feature Area**: AI - MCP - Server (Config Reflection)
> **Schema**: N/A — the tools are compiled from the booted `App`, not declared in it
> **E2E Spec**: `specs/ai/mcp/server-config-tools.spec.ts`
> **Companion Story**: [`sovrium mcp`](../../cli/commands/mcp.md) (`US-CLI-COMMANDS-MCP`) — the same four tools over stdio
> **Authorisation**: [ADR-022 amendment A8](../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md), surface 9

## US-AI-MCP-SERVER-CONFIG-TOOLS: Expose the booted configuration, its findings, its schema and its run state as read-only MCP tools

**As a** developer or operator with admin-role MCP access,
**I want to** ask my AI assistant what this instance is configured to do, whether the config on disk still validates, what the schema permits at a given path, and whether the last save was taken,
**so that** the assistant reasoning about my app is reading the configuration the instance actually booted rather than guessing from a file it has not seen — without any of it becoming a way to change what the instance runs.

### How It Works

Four tools are compiled alongside the user-defined and internals tools whenever the MCP server is
mounted. They are **static** — derived from `app.name` alone, not from `app.tables[]` — so every
instance has exactly these four and no configuration can add, remove or rename one.

| Tool                    | Arguments | Result                                                                                                  |
| ----------------------- | --------- | ------------------------------------------------------------------------------------------------------- |
| `{app}_config_read`     | none      | `{ config, files, configHash }` — the **redacted** config as booted, the `$ref` graph's files, the hash |
| `{app}_config_validate` | none      | `{ valid, findings, notices }` — in `sovrium validate --json`'s exact vocabulary                        |
| `{app}_config_schema`   | `path?`   | The Draft 2020-12 JSON Schema document, or the sub-schema at a dotted config path                       |
| `{app}_config_status`   | none      | The `status.json` document, or `{ "state": "not-running" }`                                             |

All four are read-only and are declared so: `annotations.readOnlyHint: true`, matching the
annotation contract in [server-annotations.md](server-annotations.md).

### Access — admin only on HTTP, process-scoped on stdio

A8 Part 1 splits access by transport, and the split is the authorisation rather than an
implementation detail:

> Over **HTTP**, the read tools sit behind the MCP server's existing authentication and are
> **admin-only**, matching the D4 guard every A1/A2/A6 surface sits behind. Over **stdio** there is
> no session to check and none is invented.

On HTTP that means the treatment `_auth_*` and `_system_*` tools get: a member- or viewer-role
caller does not see them in `tools/list` and cannot reach them by name (`APP-AI-MCP-CONFIG-002`).

The stdio half of the split is specified in [`sovrium mcp`](../../cli/commands/mcp.md) and is not
restated here.

### Redaction is a condition of the authorisation, not a hardening step

A8, restating A1: _"the tools reuse A1's redactor and do not grow their own"_, and
_"a config-reflection endpoint that leaks a secret is not a defective implementation of an
authorised surface — it is an unauthorised surface."_

So `{app}_config_read` serialises through `redactAppConfigForReflection`
(`src/application/use-cases/admin/config/redact-app-config.ts`) — the same function behind
`GET /api/admin/config/schema` and the console's configuration-as-booted view. Two behaviours
follow from that redactor's own rules and are asserted rather than assumed:

- A **`$env.X` token survives**. A variable name is not a credential, and it is what tells the
  operator which variable feeds the field.
- A **hardcoded literal at a declared secret path does not** — it comes back as the redaction
  placeholder, structure preserved.

### The `config` name collision, and why it is refused rather than resolved

`{app}_config_read` is also the tool name a user-defined table called `config` would compile to
(`{app}_{table}_{op}`). Two tools cannot answer to one name: whichever resolver runs first wins and
the other is unreachable — silently, with no error, and with the loser being either the operator's
own table or the config surface A8 authorises.

The reserved-prefix cross-validator already refuses `auth_*` and `system_*` table names for exactly
this reason (`isReservedInternalPrefix`). Here the collision is on an exact name rather than a
prefix, and the refusal is raised at **tool-compile time** — where the app name and the table names
are both in hand — with a message naming the offending table. Refusing loudly is the only option
that never silently shadows a data tool.

### What this story does NOT cover

- **Config write tools** (`config_list_files`, `config_read_file`,
  `config_write_file`). Those are A8 surface 10: **stdio only**, `MCP_CONFIG_WRITE=1`, default off,
  refused at parse time on HTTP. `APP-AI-MCP-CONFIG-007` asserts the HTTP half of that boundary from
  the read side — no write tool appears in an HTTP `tools/list` — and nothing here authorises one.
- `resources/*`, `prompts/*`, and `notifications/tools/list_changed`, none of which Sovrium serves.

### Configuration Example

```bash
MCP_ENABLED=true            # the tools ride the existing mount; there is no separate switch
MCP_TRANSPORT=streamable-http
```

```yaml
# app.yaml — nothing is declared for these tools. `auth` is required only because
# MCP_ENABLED=true requires it, exactly as it does for every other MCP surface.
name: crm
auth:
  strategies:
    - type: emailAndPassword
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                        | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-CONFIG-001        | An admin client sees all four `{app}_config_*` tools, each annotated `readOnlyHint`                              | ✅     |
| APP-AI-MCP-CONFIG-002        | A member-role client never sees the config tools and cannot call one by name                                     | ✅     |
| APP-AI-MCP-CONFIG-003        | `{app}_config_read` redacts a hardcoded secret and preserves the `$env.X` token beside it                        | ✅     |
| APP-AI-MCP-CONFIG-004        | `{app}_config_validate` reports the booted config valid with an empty findings list                              | ✅     |
| APP-AI-MCP-CONFIG-005        | `{app}_config_schema` with no path answers the index of the top-level keys, and the sub-schema for a dotted path | ✅     |
| APP-AI-MCP-CONFIG-006        | `{app}_config_status` returns the running instance's state from `status.json`                                    | ✅     |
| APP-AI-MCP-CONFIG-007        | No config WRITE tool is ever listed on HTTP, while the read tools in the same list prove it matchable            | ✅     |
| APP-AI-MCP-CONFIG-008        | A user-defined table named `config` is refused by name, instead of shadowing a config tool                       | ✅     |
| APP-AI-MCP-CONFIG-REGRESSION | An admin reads, validates, schemas and statuses one instance while a member sees none of it                      | ✅     |

### Implementation References

- Tool compiler: `src/presentation/api/mcp/config-tools.ts` (shared with the stdio verb)
- Role filter: `src/presentation/api/mcp/routes.ts` (`filterToolsForRole`, `isInternalTool` — the
  `_config_` infix joins `_auth_` / `_system_` here)
- Redaction: `src/application/use-cases/admin/config/redact-app-config.ts`
- Findings: `src/domain/models/app/app-excess-property-report.ts` (`ConfigFinding`)
- JSON Schema: `src/domain/models/app/app-json-schema.ts` (`generateAppJsonSchema`)
- Status file: `src/infrastructure/server/status-file.ts`
- Reserved names: `src/domain/models/app/tables/internal-tables.ts` (`isReservedInternalPrefix`)
- E2E spec: `specs/ai/mcp/server-config-tools.spec.ts`
