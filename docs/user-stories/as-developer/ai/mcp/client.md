# Agents Use External MCP Tools (Client Mode)

> **Feature Area**: AI - MCP - Client

## US-AI-MCP-CLIENT: Agents Use External MCP Tools

**As a** developer,
**I want to** connect Sovrium agents to external MCP servers,
**so that** agents can use third-party tools (web search, document fetching, code execution) as part of their workflows.

### How It Works

External MCP servers are **operator configuration**: an address and a credential are deployment facts, so they live in the environment and never in the app schema. Each server gets a **name** there. The schema author only names the servers an agent may reach, in that agent's `mcp.servers`; an agent that names none reaches none. End users can never add a server, and there is no per-user sign-in to a server: each server is reached with one service credential the operator holds.

At startup the platform opens a session with every declared server over the Streamable HTTP transport (`initialize`, then `tools/list`). The catalogue an agent is offered is exactly what its servers listed, narrowed by its `mcp.allowedTools`. When the model calls one of those tools, the platform sends `tools/call` to the server that listed it, and hands the tool's result back to the model as quoted, untrusted data.

### Environment Variables

| Variable                 | Description                                                          | Default |
| ------------------------ | -------------------------------------------------------------------- | ------- |
| `MCP_CLIENT_SERVERS`     | Comma-separated `name=url` entries; the name is lowercase kebab-case | (none)  |
| `MCP_CLIENT_TIMEOUT`     | Timeout of each request to a server, in milliseconds                 | `10000` |
| `MCP_AUTH_TYPE_{NAME}`   | Auth type for the server called `name`: `bearer`, `header`, `none`   | `none`  |
| `MCP_AUTH_TOKEN_{NAME}`  | The service credential for that server                               | (none)  |
| `MCP_AUTH_HEADER_{NAME}` | The header carrying the credential, when the type is `header`        | (none)  |

A bare URL entry (no `name=`) still works: it is named `server-1`, `server-2`… by its position, and its auth variables are `MCP_AUTH_TYPE_SERVER_1` and so on.

`{NAME}` is the server name upper-cased, hyphens turned into underscores: `registry-fr` reads `MCP_AUTH_TOKEN_REGISTRY_FR`. Keying the credential by name, not by position, means reordering the list never sends one server's credential to another.

### Configuration Example

```bash
MCP_CLIENT_SERVERS="registry=https://registry.example.com/mcp,crm=https://crm.example.com/mcp"

MCP_AUTH_TYPE_REGISTRY=bearer
MCP_AUTH_TOKEN_REGISTRY=reg-service-token

MCP_AUTH_TYPE_CRM=header
MCP_AUTH_HEADER_CRM=X-Api-Key
MCP_AUTH_TOKEN_CRM=crm-api-key
```

```text
agents:
  - name: research-agent
    role: member
    systemPrompt: 'You research French companies.'
    mcp:
      servers: [registry]
      allowedTools: [lookup_company] # optional: narrow the registry's tools
  - name: sales-agent
    role: member
    systemPrompt: 'You keep the CRM up to date.'
    mcp:
      servers: [crm]
  - name: support-agent
    role: member
    systemPrompt: 'You answer support questions.'
    # no mcp.servers: no external tool at all
```

### Schema shape

`agents[].mcp.servers` is an optional array of unique server names (lowercase kebab-case), beside `mcp.allowedTools`. A name that matches no declared server leaves the agent without that server's tools: the start and `sovrium validate` warn, naming the agent, the server and `MCP_CLIENT_SERVERS` (DEC-1589).

```yaml
agents:
  - name: research-agent
    role: member
    systemPrompt: 'You research French companies.'
    mcp:
      servers: [registry]
      allowedTools: [lookup_company]
```

### What the model sees

An external tool is offered to the model as `<server>__<tool>` (`registry__lookup_company`), with the description and argument schema the server listed. Two servers may list a tool of the same name without colliding.

### Safety rules

- **Outbound guard.** A server on a loopback, private or link-local address is refused before any request, unless the instance allows private outbound calls (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`). The status route reports it `refused`, with the reason.
- **No redirects.** A server that answers with a redirect is reported `error`; the redirect is never followed.
- **Credentials never travel back.** A credential is sent only to its server. It never appears in the status or tools routes, in a reply, or in anything sent to the model.
- **Writing needs a human.** A tool the server does not annotate `readOnlyHint: true` runs only after a human approves it, through the agent's approval queue.
- **Every call is bounded.** A request outlasting `MCP_CLIENT_TIMEOUT` is abandoned; the model is told the tool timed out, and the agent still answers.

### Who can read the status and the catalogue

`/api/ai/mcp/client/status` and `/api/ai/mcp/client/tools` name the external servers, their addresses and the tools they offer, so they are admin reads. With auth, an admin reads them; an anonymous caller or a member gets exactly the 404 an unknown route gives, so the routes do not even confirm they exist. Without auth there is no admin to be, and both routes answer that same 404 to everyone — the rule the operator console's own reads follow in an app without auth.

### Status values

| `status`      | Meaning                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| `connected`   | The session is open; `toolCount` says how many tools it lists                                         |
| `unavailable` | The server could not be reached; `reason` says why                                                    |
| `refused`     | The outbound guard refused the address; nothing was sent                                              |
| `error`       | The server answered, but not as an MCP server (a redirect…)                                           |
| `undeclared`  | An agent names it, `MCP_CLIENT_SERVERS` does not declare it; `agents` lists them, no address is given |

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                                                                           | Status |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AI-MCP-CLIENT-001 | At startup the platform opens an MCP session with each declared server (initialize, then tools/list) and reports it connected                                                                                                                                                       | ✅     |
| APP-AI-MCP-CLIENT-002 | The tool catalogue is exactly what each server returned from tools/list                                                                                                                                                                                                             | ✅     |
| APP-AI-MCP-CLIENT-003 | An agent's tool call reaches the server as tools/call with the model's arguments, and the tool's result reaches the reply                                                                                                                                                           | ✅     |
| APP-AI-MCP-CLIENT-004 | An agent's mcp.allowedTools limits which of a server's tools it is offered and may call                                                                                                                                                                                             | ✅     |
| APP-AI-MCP-CLIENT-005 | Without mcp.allowedTools an agent is offered every tool of the servers it names, with each tool's own argument schema                                                                                                                                                               | ✅     |
| APP-AI-MCP-CLIENT-006 | A bearer token declared for a server is sent on every request to it                                                                                                                                                                                                                 | ✅     |
| APP-AI-MCP-CLIENT-007 | A custom-header credential declared for a server is sent in that header, and no Authorization header is sent                                                                                                                                                                        | ✅     |
| APP-AI-MCP-CLIENT-008 | A server credential is never echoed: not by the status or tools routes, not in a reply, not to the model                                                                                                                                                                            | ✅     |
| APP-AI-MCP-CLIENT-009 | An unreachable server is reported unavailable, its tools are not offered, and the agent still answers                                                                                                                                                                               | ✅     |
| APP-AI-MCP-CLIENT-010 | With several declared servers, each tool call goes to the server that listed the tool                                                                                                                                                                                               | ✅     |
| APP-AI-MCP-CLIENT-011 | An agent reaches only the servers its mcp.servers names, and an agent naming none is offered no external tool                                                                                                                                                                       | ✅     |
| APP-AI-MCP-CLIENT-012 | A server on a loopback or private address is refused before any request, unless the instance allows private outbound calls                                                                                                                                                          | ✅     |
| APP-AI-MCP-CLIENT-013 | A redirect from an MCP server is never followed                                                                                                                                                                                                                                     | ✅     |
| APP-AI-MCP-CLIENT-014 | A tool the server does not mark read-only runs only after a human approves it                                                                                                                                                                                                       | ✅     |
| APP-AI-MCP-CLIENT-015 | A tool call that outlasts MCP_CLIENT_TIMEOUT is abandoned, the model is told it timed out, and the agent still answers                                                                                                                                                              | ✅     |
| APP-AI-MCP-CLIENT-016 | With no server declared, client mode is off: both client routes answer 404 with enabled false                                                                                                                                                                                       | ✅     |
| APP-AI-MCP-CLIENT-017 | With auth, only an admin reads the client status and tools; an anonymous caller or a member gets the 404 of an unknown route                                                                                                                                                        | ✅     |
| APP-AI-MCP-CLIENT-018 | Without auth, nobody reads the client status and tools: both answer the 404 of an unknown route                                                                                                                                                                                     | ✅     |
| APP-AI-MCP-CLIENT-019 | An agent naming an MCP server the environment does not declare starts without that server, is offered none of its tools and still answers, the start writes one warning naming the agent, the server and `MCP_CLIENT_SERVERS`, and the client status lists the server as undeclared | ✅     |
| APP-AI-MCP-CLIENT-020 | A tool call naming a server the environment does not declare is answered to the model as unavailable, naming the server, and nothing is sent to any server                                                                                                                          | ✅     |
| APP-AI-MCP-CLIENT-021 | Validating a config whose agent names a server the environment does not declare passes with one warning naming the agent, the server and `MCP_CLIENT_SERVERS`                                                                                                                       | ✅     |
| APP-AI-MCP-CLIENT-022 | With no server declared, an admin reads the client status as 200 with client mode off and each server an agent names listed as undeclared, with its agents and no address, while the tool catalogue still answers 404                                                               | ✅     |

### Inspiration

- Claude Desktop and Claude Code: servers declared by the operator in a config file, tools exposed as `mcp__<server>__<tool>`, a confirmation before a tool acts.
- The MCP specification (revision 2025-06-18): Streamable HTTP transport, `readOnlyHint` / `destructiveHint` tool annotations, which a client must treat as hints from an untrusted server — so the default is to ask, not to trust.

### E2E Spec File

- `specs/ai/mcp/client.spec.ts`

### Implementation References

- **Environment**: `src/domain/models/process-env/mcp-client.ts` (parses `MCP_CLIENT_SERVERS`, `MCP_CLIENT_TIMEOUT` and the per-name auth variables)
- **Client**: `src/infrastructure/ai/mcp-client/` (Streamable HTTP sessions, outbound guard), behind the `McpClient` port (`src/application/ports/services/mcp-client.ts`)
- **Agent tool surface**: `src/application/use-cases/agents/mcp-agent-tools.ts` (`<server>__<tool>` definitions, approval flag, quoted results)
- **Status / tools routes**: `src/presentation/api/agents/mcp-status-routes.ts`
