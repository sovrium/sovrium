# Cross-Cutting MCP Configuration

> **Feature Area**: AI MCP - Cross-Cutting
> **Schema**: App schema MCP configuration
> **API Schema**: `src/domain/models/api/ai/mcp.ts`
> **API Routes**: `GET /api/ai/mcp` (status route group: `server/status`, `client/status`, `client/tools`)
> **E2E Specs**: `specs/ai/mcp/cross-cutting.spec.ts`

## US-AI-MCP-CROSS-001: MCP Configuration

**As a** developer,
**I want to** configure MCP server and client integration via the app schema,
**so that** Sovrium can interoperate with the broader AI tooling ecosystem.

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                                                                                                                       | Status |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-CROSS-001 | MCP features are disabled by default (must be explicitly enabled)                                                                                                                                                               | ✅     |
| APP-AI-MCP-CROSS-002 | MCP server and client can be configured independently                                                                                                                                                                           | ✅     |
| APP-AI-MCP-CROSS-003 | MCP server mode (Sovrium-as-server) requires NO `AI_PROVIDER` env var. The LLM lives at the connecting client, not on Sovrium                                                                                                   | ✅     |
| APP-AI-MCP-CROSS-004 | The MCP server status says enabled only where `/mcp` is served: with `MCP_ENABLED=true` on the stdio transport, or with `MCP_SERVER_ENABLED=true` alone, it answers `404` with `enabled: false`, as `/mcp` itself answers `404` | ✅     |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/mcp/tool-definition.ts`
- **Env Schema**: `src/domain/models/process-env/mcp.ts`
- **Tool naming**: `src/domain/models/app/auth/mcp-tool-name-service.ts` (DEC-1741)
- **Internal Tables Registry**: `src/domain/models/app/tables/internal-tables.ts`
- **E2E Spec**: `specs/ai/mcp/cross-cutting.spec.ts` — `APP-AI-MCP-CROSS-003` boots the MCP server with `AI_PROVIDER` empty, lists and calls a table tool, and asserts no model was asked.
- **Server status (APP-AI-MCP-CROSS-004)**: `GET /api/ai/mcp/server/status` (`src/presentation/api/agents/mcp-status-routes.ts`) is what the console reads to tell an operator AI clients can connect at `<origin>/mcp`. It reads the same predicate as the route (HTTP tools mounted). `MCP_ENABLED` is the one switch: `MCP_SERVER_ENABLED` is not a variable of the engine and mounts nothing.
- **Decision**: DEC-022 (MCP server availability via env vars)
