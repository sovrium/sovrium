# Client Mode

> Your own agents calling tools hosted on external MCP servers: how the operator names those servers and their credentials, and how each agent picks the ones it may use.

Use when the person asks: "let my agent look up companies in the registry", "connect my agent to our CRM's tools", "give my assistant tools from another service", "only the research agent may use the registry".

## Operation

No operation ships for this yet: the operator declares the servers in the environment, then edit the config below. An AI provider must be configured.

## Config

```bash
MCP_CLIENT_SERVERS="registry=https://registry.example.com/mcp,crm=https://crm.example.com/mcp"
MCP_AUTH_TYPE_REGISTRY=bearer
MCP_AUTH_TOKEN_REGISTRY=reg-service-token
```

```yaml
auth: { strategies: [{ type: emailAndPassword }] } # agents need auth
agents:
  - name: research-agent
    role: member
    systemPrompt: You research French companies.
    mcp:
      servers: [registry]
      allowedTools: [lookup_company] # optional
  - name: support-agent
    role: member
    systemPrompt: You answer support questions. # no mcp.servers: no external tool at all
```

## Constraints on the environment

| Variable                 | Values                         | Meaning                                                              |
| ------------------------ | ------------------------------ | -------------------------------------------------------------------- |
| `MCP_CLIENT_SERVERS`     | Comma-separated `name=url`     | The external servers. Unset means client mode is off                 |
| `MCP_CLIENT_TIMEOUT`     | Milliseconds (default `10000`) | The deadline of each request to a server                             |
| `MCP_AUTH_TYPE_{NAME}`   | `bearer`, `header`, `none`     | How to authenticate to the server called `name`. Default `none`      |
| `MCP_AUTH_TOKEN_{NAME}`  | A string                       | The service credential for that server                               |
| `MCP_AUTH_HEADER_{NAME}` | A header name                  | The header carrying it, when the type is `header` (e.g. `X-Api-Key`) |

- `{NAME}` is the server name in capitals, hyphens turned to underscores: `registry-fr` reads `MCP_AUTH_TOKEN_REGISTRY_FR`.
- Servers and credentials live in the environment, never in the schema. Each server is reached with the operator's one service credential; end users cannot add a server or sign in to one.

## Constraints on an agent

- An agent reaches only the servers listed in its `mcp.servers`; `mcp.allowedTools` narrows their tools further.
- The model sees each tool as `<server>__<tool>`, such as `registry__lookup_company`. An `allowedTools` entry matches either form. A name matching no listed tool offers nothing: check the real names on the tools route (**Client Mode Servers and Status**).
- `tools` scopes what the agent may do inside the app; `mcp.servers` and `mcp.allowedTools` scope what it may reach outside.
- An agent naming an undeclared server starts without that server's tools. The server start and `sovrium validate` both warn, naming the agent, the server and `MCP_CLIENT_SERVERS`. Nothing is sent.

## Prove it live

`sovrium validate` prints no warning naming `MCP_CLIENT_SERVERS`. Ask the research agent to look up a company: the answer cites the registry, and `GET /api/ai/mcp/client/status` shows `registry` as `connected`.
