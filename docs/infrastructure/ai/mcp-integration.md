# Model Context Protocol (MCP) Integration

**Decision**: [ADR-029](../../architecture/decisions/029-better-auth-mcp-and-sdk-v2.md). Sovrium
serves its tables, automations and administration reads to an AI client as an MCP server: a Hono
route on the app's own port, authenticated by Better Auth's OAuth provider (`@better-auth/mcp`),
with JSON-RPC handled by `@modelcontextprotocol/server`.

## Where it lives

| File                                                          | Purpose                                                                                      |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `src/presentation/api/mcp/routes.ts`                          | Mounts the `/mcp` JSON-RPC route                                                             |
| `src/presentation/api/mcp/tool-compiler.ts`                   | Compiles tables and actions into the exposed tool catalogue                                  |
| `src/presentation/api/mcp/auth.ts`                            | Per-request MCP authentication                                                               |
| `src/infrastructure/auth/better-auth/plugins/oauth-server.ts` | Mounts `mcp()`, the OAuth provider MCP binds to                                              |
| `src/infrastructure/auth/better-auth/mcp-resource-server.ts`  | `mcpResourceIdentifier()`, the RFC 8707 resource id                                          |
| `src/domain/models/process-env/mcp.ts`                        | The env schema: `parseMcpEnvConfig` decodes it, `validateMcpEnv` refuses a wrong set at boot |
| `src/domain/models/process-env/mcp-client.ts`                 | The env of the client path                                                                   |

## Configuration

| Variable             | Meaning                                                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MCP_ENABLED`        | **The master switch, off by default.** `/mcp` mounts only when it is `true` and `MCP_TRANSPORT` is `streamable-http` (`mcpHttpToolsMountedIn`, `src/domain/models/process-env/mcp-http-tools.ts`) |
| `MCP_CLIENT_TIMEOUT` | The per-request deadline on the client path, 10000 ms by default                                                                                                                                  |

Print the whole set instead of copying it here:

```bash
grep -o 'env\.MCP_[A-Z_]*' src/domain/models/process-env/mcp.ts | sort -u
```

`GET /api/ai/mcp/server/status` (`src/presentation/api/agents/mcp-status-routes.ts`) answers 200
exactly where `/mcp` is mounted and 404 everywhere else, through the same predicate.

With `MCP_ENABLED=true`, a retired name (`MCP_TOKEN_*`, or `MCP_AUTH_STRATEGY=token`) refuses the
boot with a message naming the replacement.

## References

- MCP Specification: https://spec.modelcontextprotocol.io/
- MCP TypeScript SDK: https://github.com/modelcontextprotocol/typescript-sdk
