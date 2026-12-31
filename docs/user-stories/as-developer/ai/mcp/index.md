# MCP Integration (Model Context Protocol)

> **Feature Area**: AI - MCP Integration
> **Schemas**: `src/domain/models/process-env/mcp.ts` + `src/domain/models/app/tables/internal-tables.ts`

---

## Overview

MCP (Model Context Protocol) integration enables bidirectional AI tool interoperability. Sovrium can expose its capabilities as MCP tools for external AI agents (server mode) and can connect Sovrium agents to external MCP servers for additional tool capabilities (client mode).

**Server mode**: External AI assistants (Claude Desktop, Claude Code, ChatGPT Dev Mode, Cursor) connect to Sovrium and call generated tools — table CRUD and manual-automation invocation — authenticated with an API key on `x-api-key` or an OAuth 2.1 access token on `Authorization: Bearer`, both verified against the platform's Better Auth plugins. The header a request carries selects the verifier — there is no configured strategy — which is why `MCP_ENABLED=true` requires `app.auth`. An AI connected to a user account does exactly what that user can do, over MCP as over REST: every table and manual automation the account may use is a tool, under the same roles, table permissions, field rules and Z-3 row-level permissions. Server availability is operator-controlled via env vars (`MCP_ENABLED` is the one switch, then `MCP_TRANSPORT`, `MCP_MOUNT_PATH`, …); the config declares no AI-specific key. A config declaring `aiAccess` is refused with a migration message, and an action template is never a tool (DEC-1741).

**Client mode**: Sovrium agents can call tools from external MCP servers (web search, document fetching, code execution, etc.) as part of their workflows.

### Three-Surface Architecture

```
┌────────────────────────────┐
│  External AI Clients       │
│  (Claude Desktop / Code,   │
│   ChatGPT Dev Mode, Cursor)│
└──────────────┬─────────────┘
               │  MCP (stdio | streamable-http)
               │  Auth: bearer token | OAuth 2.1
               ▼
┌────────────────────────────────────────────────────┐
│  Sovrium  (env-controlled mount)                    │
│                                                     │
│   /mcp ─── [tools/list] ────────────┐              │
│            ↓                         ▼              │
│        Filter by role               JSON-RPC engine │
│                                                     │
│   Surfaces (gated by the user's permissions):      │
│   ┌─────────────────────────────────────┐          │
│   │ 1. User-defined tables               │          │
│   │    {app}_{table}_{op} (CRUD)         │          │
│   │                                       │          │
│   │ 2. Manual automations                 │          │
│   │    {app}_automation_{name}            │          │
│   │                                       │          │
│   │ 3. Admin internals (read-only)        │          │
│   │    {app}_auth_*_list / _read          │          │
│   │    {app}_system_*_list / _read        │          │
│   │    (denylisted secret columns)        │          │
│   │                                       │          │
│   │ 4. Admin reads (read-only, audited)   │          │
│   │    {app}_admin_<area>_<verb>          │          │
│   │    (same use-cases as /api/admin/*)   │          │
│   └─────────────────────────────────────┘          │
│                                                     │
│   Audit  →  system.ai_tool_calls                    │
│   Rate-limit  per token / OAuth client_id           │
└────────────────────────────────────────────────────┘
```

---

## Sub-Feature Index

| Feature              | Description                                                                    | User Story                                                 |
| -------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Server (foundation)  | Mount the `/mcp` route from env vars; default-off; opt-in operator switch      | [server.md](server.md)                                     |
| Server: tables       | Every table the user may use is an MCP tool, under its permissions             | [server-tables.md](server-tables.md)                       |
| Server: automations  | Every manual automation the user may start is a named MCP tool                 | [server-automations.md](server-automations.md)             |
| Server: actions      | An action template is never an MCP tool                                        | [server-actions.md](server-actions.md)                     |
| Server: internals    | Read-only auth/system pgSchema tables for admin role with denylist             | [server-internals.md](server-internals.md)                 |
| Server: admin reads  | Admin-only read tools mirroring the admin API (automation runs first), audited | [server-admin-reads.md](server-admin-reads.md)             |
| Server: admin parity | One admin read tool for every other admin read route, eight areas              | [server-admin-parity.md](server-admin-parity.md)           |
| Server: config tools | Read-only config, findings, JSON Schema and run state (ADR-022 A8 surface 9)   | [server-config-tools.md](server-config-tools.md)           |
| Server: annotations  | Engine risk hints (`readOnly`, `destructive`, `idempotent`, `openWorld`)       | [server-annotations.md](server-annotations.md)             |
| Server: auth (token) | Static per-role bearer-token authentication                                    | [server-auth-tokens.md](server-auth-tokens.md)             |
| Server: auth (OAuth) | OAuth 2.1 against Better Auth OAuth-server-mode plugin                         | [server-auth-oauth.md](server-auth-oauth.md)               |
| Server: RBAC         | RBAC + Z-3 row-level enforcement identical to human sessions                   | [server-rbac.md](server-rbac.md)                           |
| Server: field perms  | The field rules decide what every tool reads and writes                        | [server-field-permissions.md](server-field-permissions.md) |
| Server: transport    | `stdio` for IDEs, `streamable-http` for remote clients                         | [server-transport.md](server-transport.md)                 |
| Server: rate limit   | Per-token request rate limits with 429 + standard headers                      | [server-rate-limit.md](server-rate-limit.md)               |
| Server: audit        | Log every tool call to `system.ai_tool_calls`                                  | [server-audit.md](server-audit.md)                         |
| Server: discovery    | Modern MCP `server/discover` + `tools/list` flow                               | [server-discovery.md](server-discovery.md)                 |
| Client               | Sovrium agents consume external MCP servers as tools                           | [client.md](client.md)                                     |
| Client: elicitation  | A declared server's question reaches the person chatting, as `ask_user` does   | [client-elicitation.md](client-elicitation.md)             |
| Cross-cutting        | Default-off, independent server/client config, no LLM dependency on server     | [cross-cutting.md](cross-cutting.md)                       |

---

## Cross-Cutting Acceptance Criteria

The following criteria apply to ALL MCP sub-features. They are documented as
`US-AI-MCP-CROSS-001` in [cross-cutting.md](cross-cutting.md), which is the
canonical story — this index links to it rather than restating it, so the
acceptance-criteria table has exactly one home.

---

## Regression Tests

| Spec ID                                        | Description                                                    | Spec File                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| APP-AI-MCP-CROSS-REGRESSION                    | Cross-cutting MCP configuration                                | `specs/ai/mcp/cross-cutting.spec.ts`                                       |
| APP-AI-MCP-SERVER-REGRESSION                   | Foundation: env-var mount + default-off                        | `specs/ai/mcp/server.spec.ts`                                              |
| APP-AI-MCP-TABLES-REGRESSION                   | Tables-as-tools workflow                                       | `specs/ai/mcp/server-tables.spec.ts`                                       |
| APP-AI-MCP-AUTOMATIONS-REGRESSION              | Manual automation MCP tool workflow                            | `specs/ai/mcp/server-automations.spec.ts`                                  |
| APP-AI-MCP-ACTIONS-REGRESSION                  | An action template is never a tool                             | `specs/ai/mcp/server-actions.spec.ts`                                      |
| APP-AI-MCP-INTERNALS-REGRESSION                | Admin internals exposure with denylist                         | `specs/ai/mcp/server-internals.spec.ts`                                    |
| APP-AI-MCP-ADMIN-REGRESSION                    | Admin read tools: run history investigated over MCP            | `specs/ai/mcp/server-admin-reads.spec.ts`                                  |
| APP-AI-MCP-ADMINP-CONTRACT-REGRESSION          | Every admin read route has exactly one admin read tool         | `specs/ai/mcp/server-admin-parity/every-admin-read-has-a-tool.spec.ts`     |
| APP-AI-MCP-ADMINP-PEOPLE-REGRESSION            | People and access reviewed over MCP                            | `specs/ai/mcp/server-admin-parity/people-and-access-reads.spec.ts`         |
| APP-AI-MCP-ADMINP-AGENTS-REGRESSION            | Agent conversations read over MCP                              | `specs/ai/mcp/server-admin-parity/agent-conversation-reads.spec.ts`        |
| APP-AI-MCP-ADMINP-FORMS-REGRESSION             | Form submissions triaged over MCP                              | `specs/ai/mcp/server-admin-parity/form-and-submission-reads.spec.ts`       |
| APP-AI-MCP-ADMINP-BUCKETS-REGRESSION           | Storage audited over MCP                                       | `specs/ai/mcp/server-admin-parity/bucket-and-file-reads.spec.ts`           |
| APP-AI-MCP-ADMINP-LINKS-CONNECTIONS-REGRESSION | Links and integrations checked over MCP, no secret leaves      | `specs/ai/mcp/server-admin-parity/link-and-connection-reads.spec.ts`       |
| APP-AI-MCP-ADMINP-CONFIG-REGRESSION            | Running configuration inspected over MCP, no credential leaves | `specs/ai/mcp/server-admin-parity/configuration-and-release-reads.spec.ts` |
| APP-AI-MCP-ADMINP-CONSOLE-REGRESSION           | Instance pulse taken over MCP                                  | `specs/ai/mcp/server-admin-parity/console-overview-reads.spec.ts`          |
| APP-AI-MCP-ADMINP-DESIGN-SYSTEM-REGRESSION     | Design system read over MCP                                    | `specs/ai/mcp/server-admin-parity/design-system-reads.spec.ts`             |
| APP-AI-MCP-CONFIG-REGRESSION                   | Config read tools, admin-only, on HTTP                         | `specs/ai/mcp/server-config-tools.spec.ts`                                 |
| APP-AI-MCP-ANNOT-REGRESSION                    | Risk-annotation compilation                                    | `specs/ai/mcp/server-annotations.spec.ts`                                  |
| APP-AI-MCP-AUTH-TOK-REGRESSION                 | API-key authentication workflow at `/mcp`                      | `specs/ai/mcp/server-auth-tokens.spec.ts`                                  |
| APP-AI-MCP-AUTH-OAUTH-REGRESSION               | OAuth 2.1 authorization flow                                   | `specs/ai/mcp/server-auth-oauth.spec.ts`                                   |
| APP-AI-MCP-RBAC-REGRESSION                     | RBAC + Z-3 row-level enforcement                               | `specs/ai/mcp/server-rbac.spec.ts`                                         |
| APP-AI-MCP-FIELDS-REGRESSION                   | The field rules over MCP, admin and member                     | `specs/ai/mcp/server-field-permissions.spec.ts`                            |
| APP-AI-MCP-TRANSPORT-REGRESSION                | stdio + streamable-http transport switching                    | `specs/ai/mcp/server-transport.spec.ts`                                    |
| APP-AI-MCP-RATE-REGRESSION                     | Per-token rate limiting                                        | `specs/ai/mcp/server-rate-limit.spec.ts`                                   |
| APP-AI-MCP-AUDIT-REGRESSION                    | Audit row generation                                           | `specs/ai/mcp/server-audit.spec.ts`                                        |
| APP-AI-MCP-DISCOVERY-REGRESSION                | `server/discover` + `tools/list` discovery flow                | `specs/ai/mcp/server-discovery.spec.ts`                                    |
| APP-AI-MCP-CLIENT-REGRESSION                   | MCP client external tool usage workflow                        | `specs/ai/mcp/client.spec.ts`                                              |
| APP-AI-MCP-ELICIT-REGRESSION                   | A server's question relayed to the person chatting             | `specs/ai/mcp/client-elicitation.spec.ts`                                  |
