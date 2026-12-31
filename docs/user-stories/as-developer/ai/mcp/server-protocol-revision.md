# MCP Server Protocol Revision, Stated to Its Clients

> **Feature Area**: AI - MCP Server
> **Schema**: `src/presentation/api/mcp/routes.ts`
> **E2E Specs**: none yet
> **Status**: `[ ]` Not Started: the connection guide states the revisions; no spec holds it to them yet.

---

## Context

A developer connecting a client to an app's MCP server over HTTP needs to know, before connecting, which protocol revisions the server speaks. The server answers the current revision, `2026-07-28`, and the older ones clients still send, statelessly (`APP-AI-MCP-DISCOVERY-007` to `-010`, `server-discovery.md`). The connection guide (`src/presentation/api/mcp/mcp-clients.docs.md`) names them and prints a verification request. This story holds the guide to what the server does: the request it prints must be one the server accepts.

---

## US-AI-MCP-SERVER-PROTOCOL-REVISION: A client learns which protocol revision the server speaks before it connects

**As a** developer connecting an assistant or a script to a deployed app over MCP,
**I want to** read in the connection guide which protocol revision the server requires, and get a refusal that names it if my client speaks another,
**so that** I fix my client instead of debugging a credential that was never the problem.

### Acceptance Criteria

| Spec ID   | Criterion                                                                                                            | Status |
| --------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| _planned_ | The verification request printed in the connection guide, sent as printed with a valid key, returns the tool list    | [ ]    |
| _planned_ | An `initialize` request from an older client is answered in its own revision (superseded: see `server-discovery.md`) | [ ]    |
| _planned_ | The connection guide names the required revision and the refusal an older client receives                            | [ ]    |

### Implementation References

- **Route and era**: `src/presentation/api/mcp/routes.ts` (`createMcpHandler(…, { legacy: 'stateless' })`)
- **The article**: `src/presentation/api/mcp/mcp-clients.docs.md` ("Verifying the connection")
- **The decision**: `docs/architecture/decisions/029-better-auth-mcp-and-sdk-v2.md` (D5)
- **Existing criteria**: `server-discovery.md` in this directory (`APP-AI-MCP-DISCOVERY-001`, `-007`)
