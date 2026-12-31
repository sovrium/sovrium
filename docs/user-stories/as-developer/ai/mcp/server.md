# Sovrium-as-MCP-Server (Foundation)

> **Feature Area**: AI - MCP - Server (Foundation)
> **Schema**: `src/domain/models/process-env/mcp.ts`
> **E2E Spec**: `specs/ai/mcp/server.spec.ts`

## US-AI-MCP-SERVER: Mount the MCP server route from environment configuration

**As a** developer,
**I want to** opt my Sovrium app into an MCP-callable surface by setting environment variables,
**so that** AI assistants (Claude Desktop, Claude Code, ChatGPT Dev Mode, Cursor) can discover and call my application's data and workflows over the standard Model Context Protocol — without me writing or maintaining a separate MCP server.

### How It Works

MCP server availability is **operator-controlled via environment variables**, mirroring the pattern established by `DATABASE_URL`, `STORAGE_PROVIDER`, and `AI_PROVIDER` (DEC-009). `MCP_ENABLED` is the operator's one switch. Once it is on, an AI connected to a user account can do exactly what that user can do through the records API and the automation trigger route: every table and every manual automation the account may use is a tool, under the same roles, table permissions, field rules and row rules. The schema declares no AI-specific key (DEC-1741); `aiAccess` is refused with a migration message.

**Default: off.** A freshly-installed Sovrium binary does NOT expose an MCP surface. The operator must explicitly opt in. This mirrors `AI_PROVIDER` being unset by default (DEC-009).

When `MCP_ENABLED=true`, the platform mounts a route at `MCP_MOUNT_PATH` (default `/mcp`) using the transport selected via `MCP_TRANSPORT` (default `streamable-http`; `stdio` is also supported for local IDE integration). On startup, the platform validates the env-var combination via `validateMcpEnv()` and refuses to boot — every rule below scoped to `MCP_ENABLED=true`, so an instance that never mounts `/mcp` is unaffected:

1. **`app.auth` is not configured.** Both credentials `/mcp` accepts are Better Auth plugins, so without `app.auth` nobody could authenticate to the route the operator just asked to mount. The error names `app.auth`.
2. **A retired `MCP_TOKEN_ADMIN/MEMBER/VIEWER` is still set.** The static tokens were removed by DEC-095; the refusal carries the migration path rather than ignoring the var silently and leaving the operator believing a secret they issued is what guards `/mcp`.
3. **`MCP_AUTH_STRATEGY=token` is set.** It names a mechanism that no longer exists. `MCP_AUTH_STRATEGY=oauth2` is still accepted, as a deprecated no-op — it asks for what it now always gets.

**Authentication is not configured here.** `/mcp` dispatches on the header a request carries — `x-api-key` to the API-key verifier, `Authorization: Bearer` to the OAuth resource server — so there is no strategy to select and no credential to declare as an env var. See `server-auth-tokens.md` and `server-auth-oauth.md`.

### Environment Variables

| Variable                    | Default           | Purpose                                                                 |
| --------------------------- | ----------------- | ----------------------------------------------------------------------- |
| `MCP_ENABLED`               | `false`           | Master switch — server only mounts the route when `true`                |
| `MCP_TRANSPORT`             | `streamable-http` | `stdio` for local IDE integration; `streamable-http` for remote clients |
| `MCP_MOUNT_PATH`            | `/mcp`            | Hono route prefix when `transport=streamable-http`                      |
| `MCP_RATE_LIMIT_PER_MINUTE` | `60`              | Per-token requests per minute                                           |
| `MCP_RATE_LIMIT_PER_DAY`    | `5000`            | Per-token requests per day                                              |
| `MCP_AUDIT_ENABLED`         | `true`            | Log every tool call to `system.ai_tool_calls`                           |
| `MCP_EXPOSE_INTERNALS`      | `true`            | Expose `auth` + `system` pgSchema tables read-only to admin role        |
| `MCP_CONFIRM_DESTRUCTIVE`   | `true`            | Compile `destructiveHint=true` onto delete tools and non-idempotent ops |

**Not an HTTP variable — `MCP_CONFIG_WRITE`.** It enables the config **write** tools, which [ADR-022 amendment A8](../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md) confines to **stdio** as surface 10. Setting it here does not widen this server: an HTTP instance compiles no write tool whatever its value, which is what `APP-AI-MCP-CONFIG-007` asserts. It is listed in this table's neighbourhood rather than in it so that an operator who sets it on a deployed server finds out here that it bought them nothing — the boot says the same thing out loud, and the surface it actually belongs to is [`mcp-config-write.md`](../../cli/commands/mcp-config-write.md) (`US-CLI-COMMANDS-MCP-CONFIG-WRITE`), served by `sovrium mcp --project`.

**Retired — refused at boot when `MCP_ENABLED=true`** (DEC-095). These are not live configuration and are listed only so an operator upgrading from an older release recognises the names:

| Variable                          | Behaviour now                                                             |
| --------------------------------- | ------------------------------------------------------------------------- |
| `MCP_TOKEN_{ADMIN,MEMBER,VIEWER}` | **Refused at boot** — the static per-role tokens were removed; unset them |
| `MCP_AUTH_STRATEGY=token`         | **Refused at boot** — names a strategy that no longer exists              |
| `MCP_AUTH_STRATEGY=oauth2`        | Accepted as a deprecated no-op — it asks for what it now always gets      |

The migration path (issue an API key under `app.auth.apiKeys` and present it on `x-api-key`) is in `server-auth-tokens.md`.

### Configuration Example

```bash
# .env — opt the operator into MCP server mode.
# No credential is declared here: callers authenticate with an API key on
# x-api-key or an OAuth access token on Authorization: Bearer. Both are Better
# Auth plugins, so this app MUST also configure `app.auth` or the boot is refused.
MCP_ENABLED=true
MCP_TRANSPORT=streamable-http
MCP_MOUNT_PATH=/mcp
MCP_RATE_LIMIT_PER_MINUTE=60
MCP_AUDIT_ENABLED=true
MCP_EXPOSE_INTERNALS=true
```

The schema declares nothing more. What a connected AI may reach follows from what the app already says about its people:

```yaml
tables:
  - name: contacts
    permissions:
      read: ['admin', 'member']
      create: ['admin', 'member']
      update: ['admin']
      delete: ['admin']
```

A member's AI is offered `contacts` read, list and create; an admin's AI all five tools; a viewer's AI none. Action templates are never tools: to let an AI start one, call it from a manual automation and set that automation's trigger permission.

### Architectural Boundary

| Concern                                       | Lives in                                             |
| --------------------------------------------- | ---------------------------------------------------- |
| Whether MCP is mounted at all                 | Env var                                              |
| Transport, port, mount path                   | Env var                                              |
| Rate limits, audit toggle, internals exposure | Env var                                              |
| Which credentials authenticate a caller       | `app.auth`                                           |
| Who may read or change _this table_           | App schema (`permissions`, the same rules REST uses) |
| Tool names, descriptions and risk hints       | Engine                                               |

This split mirrors `STORAGE_PROVIDER` (env, picks backend) vs `app.tables[].fields[type=single-attachment]` (schema, declares attachment intent).

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                      | Status |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-SERVER-001 | When `MCP_ENABLED=false` (or unset), the `/mcp` route returns 404 even with valid bearer tokens                                                                                                | ✅     |
| APP-AI-MCP-SERVER-002 | When `MCP_ENABLED=true`, the configured `MCP_MOUNT_PATH` (default `/mcp`) mounts and `server/discover` succeeds                                                                                | ✅     |
| APP-AI-MCP-SERVER-003 | `server/discover` advertises the server name and version (in response `_meta`)                                                                                                                 | ✅     |
| APP-AI-MCP-SERVER-004 | With `MCP_ENABLED=true`, `tools/list` holds no table tool for a caller whose role may use no table, though the app declares tables                                                             | ✅     |
| APP-AI-MCP-SERVER-005 | `tools/list` includes, with no AI-specific key in the config, a tool for each operation the caller's role may perform on each table                                                            | ✅     |
| APP-AI-MCP-SERVER-006 | Server refuses to start when MCP is enabled with no credential source (`MCP_ENABLED=true` and no `app.auth`), naming `app.auth`; the same app with `app.auth` boots                            | ✅     |
| APP-AI-MCP-SERVER-007 | Server refuses to start when an MCP env var is malformed (`MCP_MOUNT_PATH=/MCP` violates the lowercase pattern), with an `MCP env validation failed` error; the same boot with `/mcp` succeeds | ✅     |
| APP-AI-MCP-SERVER-008 | When `MCP_ENABLED=false`, the absence of the `/mcp` route does not affect any other Sovrium endpoint                                                                                           | ✅     |
| APP-AI-MCP-SERVER-009 | Custom `MCP_MOUNT_PATH=/api/mcp` mounts the server at `/api/mcp` and `/mcp` returns 404                                                                                                        | ✅     |
| APP-AI-MCP-SERVER-010 | No `MCP_AUTH_STRATEGY` is needed. The header presented selects the verifier: an API key on `x-api-key` authenticates to `/mcp` with nothing configuring it                                     | ✅     |

### E2E Spec File

- `specs/ai/mcp/server.spec.ts`

### Implementation References

- **Env Schema**: `src/domain/models/process-env/mcp.ts`
- **Decision**: DEC-1741 (an AI does what its user can do; `aiAccess` removed)
- **Internal Tables Registry**: `src/domain/models/app/tables/internal-tables.ts`
- **Decision**: DEC-022 (MCP server availability via env vars)
- **Related**: DEC-009 (`AI_PROVIDER` env-var pattern this mirrors)
