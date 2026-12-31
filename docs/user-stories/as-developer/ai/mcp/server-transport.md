# MCP Transport Selection (stdio + Streamable HTTP)

> **Feature Area**: AI - MCP - Server (Transport)
> **Schema**: `src/domain/models/process-env/mcp.ts` (`McpTransportSchema`)
> **E2E Spec**: `specs/ai/mcp/server-transport.spec.ts`

## US-AI-MCP-SERVER-TRANSPORT: Support both stdio and Streamable HTTP transports

**As a** Sovrium operator,
**I want to** choose between MCP's two standard transports (stdio for local IDE integration, Streamable HTTP for remote clients) via a single env var,
**so that** I can run Sovrium-as-MCP locally next to Claude Code (stdio) OR remotely behind nginx for Claude Desktop (Streamable HTTP) without changing the schema or running two separate processes.

### How It Works

`MCP_TRANSPORT` selects the transport at boot time. Default: `streamable-http`.

| Value             | Behavior                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------- |
| `streamable-http` | Default. Mounts a Hono route at `MCP_MOUNT_PATH` (default `/mcp`). Accepts POST + GET (server-sent events). |
| `stdio`           | Suppresses the `/mcp` HTTP mount. The Hono server still runs; nothing on this code path reads stdin.        |

**`MCP_TRANSPORT=stdio` does not, by itself, serve MCP over stdio.** It is an
_un-mount_ switch: `setupMcpRoutes` returns the Hono app untouched
(`src/presentation/api/mcp/routes.ts`), and no part of `sovrium start` ever reads
stdin. That is what `APP-AI-MCP-TRANSPORT-008` asserts and all it asserts.

**The stdio entry point is a separate verb**: `sovrium mcp --project <dir>`, which
serves the four read-only config tools over newline-delimited JSON-RPC and is
specified in [`sovrium mcp`](../../cli/commands/mcp.md)
(`US-CLI-COMMANDS-MCP`). It is reached by running the binary, not by setting this
variable, and it does not boot a web server at all.

**Streamable HTTP mode** uses the MCP-spec-mandated single endpoint that handles both client→server requests (POST) and server→client streaming (GET with SSE).

**Mount path**: `MCP_MOUNT_PATH` (default `/mcp`) is honored only when `transport=streamable-http`. In stdio mode, `MCP_MOUNT_PATH` is ignored. The path must match the regex `/^\/[a-z0-9\-/]*$/`.

### Configuration Example

```bash
# Local IDE integration (Claude Code)
MCP_ENABLED=true
MCP_TRANSPORT=stdio

# Remote clients (Claude Desktop via Streamable HTTP)
MCP_ENABLED=true
MCP_TRANSPORT=streamable-http
MCP_MOUNT_PATH=/mcp
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                                                                    | Status |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-TRANSPORT-001 | Default `MCP_TRANSPORT` (when unset) resolves to `streamable-http`                                                                                                                           | ✅     |
| APP-AI-MCP-TRANSPORT-002 | With `MCP_TRANSPORT=streamable-http`, `POST /mcp` accepts a JSON-RPC request carrying the `2026-07-28` envelope                                                                              | ✅     |
| APP-AI-MCP-TRANSPORT-003 | With `MCP_TRANSPORT=streamable-http`, `GET /mcp` responds with `text/event-stream` Content-Type for SSE streaming                                                                            | ✅     |
| APP-AI-MCP-TRANSPORT-004 | Schema decode rejects `MCP_TRANSPORT=tcp` (or any value other than `stdio` / `streamable-http`) with a Literal error                                                                         | ✅     |
| APP-AI-MCP-TRANSPORT-005 | Custom `MCP_MOUNT_PATH=/api/v1/mcp` mounts the route at that path, and `/mcp` returns 404                                                                                                    | ✅     |
| APP-AI-MCP-TRANSPORT-006 | Schema decode rejects `MCP_MOUNT_PATH=mcp` (no leading slash) with a pattern validation error                                                                                                | ✅     |
| APP-AI-MCP-TRANSPORT-007 | Schema decode rejects `MCP_MOUNT_PATH=/MCP` (uppercase chars) with a pattern validation error                                                                                                | ✅     |
| APP-AI-MCP-TRANSPORT-008 | With `MCP_TRANSPORT=stdio`, the `/mcp` HTTP route is NOT mounted (returns 404 even when `MCP_ENABLED=true`)                                                                                  | ✅     |
| APP-AI-MCP-TRANSPORT-009 | With `MCP_ENABLED` spelled `TRUE` or `1`, which mounts `/mcp` as `true` does, a genuine OAuth access token is accepted and the tools of the account that signed in are listed, never a `500` | ✅     |

### E2E Spec File

- `specs/ai/mcp/server-transport.spec.ts`

### Implementation References

- **Env Schema**: `src/domain/models/process-env/mcp.ts` (`McpTransportSchema`, `mountPath`)
- **MCP Spec — Transports**: https://spec.modelcontextprotocol.io/specification/basic/transports/
- **Every spelling of the switch (APP-AI-MCP-TRANSPORT-009)**: the env schema reads `true`, `TRUE` and `1` as on, and the route mounts for each. The boot step that seeds the resource server's own OAuth client (`seedMcpResourceServerClient`, called from `src/infrastructure/server/startup-database.ts`) reads the predicate the route reads (`mcpHttpToolsMountedIn`), so the client is seeded whenever the route is mounted.
- **Decision**: DEC-022 (MCP server availability via env vars), Q1
