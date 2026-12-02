# Client Mode

> The mirror of server mode: your own agents reaching tools hosted on external MCP servers: how the operator names those servers, how an agent picks them, and what the status routes show.

In client mode, your agents call tools published by an external MCP server, such as a company registry or a CRM. The operator declares the servers; each agent names the ones it may use. An AI provider must be configured.

```bash
MCP_CLIENT_SERVERS="registry=https://registry.example.com/mcp,crm=https://crm.example.com/mcp"

MCP_AUTH_TYPE_REGISTRY=bearer
MCP_AUTH_TOKEN_REGISTRY=reg-service-token

MCP_AUTH_TYPE_CRM=header
MCP_AUTH_HEADER_CRM=X-Api-Key
MCP_AUTH_TOKEN_CRM=crm-api-key
```

## Declaring external servers

Servers and their credentials live in the environment, never in the schema. Each server has a name, and its credential variables are keyed by that name.

| Variable                 | Values                         | Meaning                                                         |
| ------------------------ | ------------------------------ | --------------------------------------------------------------- |
| `MCP_CLIENT_SERVERS`     | Comma-separated `name=url`     | The external servers. Unset means client mode is off            |
| `MCP_CLIENT_TIMEOUT`     | Milliseconds (default `10000`) | The deadline of each request to a server                        |
| `MCP_AUTH_TYPE_{NAME}`   | `bearer`, `header`, `none`     | How to authenticate to the server called `name`. Default `none` |
| `MCP_AUTH_TOKEN_{NAME}`  | A string                       | The service credential for that server                          |
| `MCP_AUTH_HEADER_{NAME}` | A header name                  | The header carrying it, when the type is `header`               |

`{NAME}` is the server name in capitals, hyphens turned to underscores: `registry-fr` reads `MCP_AUTH_TOKEN_REGISTRY_FR`. Each server is reached with the operator's one service credential. End users cannot add a server or sign in to one.

:::details When the boot refuses the server list

- A name that is not lowercase kebab-case, the same name twice, an address that is not http(s), or an unknown auth type.
- A `bearer` or `header` type with no token, or a `header` type with no header name.
- A position-only variable such as `MCP_AUTH_TOKEN_1`. A bare URL entry is named `server-1`, `server-2`, and so on: use `MCP_AUTH_TOKEN_SERVER_1`.
- Each refusal names the variable to fix and never prints a credential.

:::

:::details When a server is never dialled

- A loopback, private-network or link-local address, or a name resolving to one, is refused before anything is sent. Set `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` for a server on your own network.
- A server that answers with a redirect is reported in error. Redirects are never followed.
- Sovrium connects in the background after boot. An unreachable server is retried on a later read, at most every thirty seconds, so one that starts late is picked up without a restart.

:::

## Scoping an agent

An agent reaches only the servers listed in its `mcp.servers`. `mcp.allowedTools` narrows their tools further.

```yaml
agents:
  - name: research-agent
    role: member
    systemPrompt: You research French companies.
    mcp:
      servers: [registry]
      allowedTools: [lookup_company] # optional
  - name: support-agent
    role: member
    systemPrompt: You answer support questions.
    # no mcp.servers: no external tool at all
```

The model sees each tool as `<server>__<tool>`, such as `registry__lookup_company`. An `allowedTools` entry matches either form. A name matching no listed tool offers nothing, so check the real names on the tools route.

`tools` scopes what the agent may do inside the app. `mcp.servers` and `mcp.allowedTools` scope what it may reach outside.

:::details When an agent names an undeclared server

- The agent starts without that server's tools. The server start and `sovrium validate` both warn, naming the agent, the server and `MCP_CLIENT_SERVERS`. Nothing is sent.

:::

## Inspecting what is available

Two read-only routes check the wiring without prompting a model. Only an admin reads them; anyone else gets `404`, and an app without `auth` has no admin to read them.

```bash
curl --cookie "$SOVRIUM_SESSION" https://your-app.example.com/api/ai/mcp/client/status
```

```json
{
  "enabled": true,
  "servers": [
    {
      "name": "registry",
      "url": "https://registry.example.com/mcp",
      "authType": "bearer",
      "status": "connected",
      "toolCount": 2
    }
  ]
}
```

| `status`      | Meaning                                                                |
| ------------- | ---------------------------------------------------------------------- |
| `connected`   | The session is open; `toolCount` says how many tools the server listed |
| `unavailable` | The server could not be reached; `reason` says why                     |
| `refused`     | The address was refused before anything was sent; `reason` says why    |
| `error`       | The server answered, but not as an MCP server (a redirect, an error)   |

```bash
curl --cookie "$SOVRIUM_SESSION" https://your-app.example.com/api/ai/mcp/client/tools
```

The tools route lists each connected server's tools with their name, description and argument schema. Neither route shows a token: the status carries the auth type and header name only, and server errors are scrubbed of the credential. With no server declared, both answer `404` with `{ "enabled": false }`.

## Calling an agent

Wherever an agent runs (chat, an `ai:agent` automation step, a scheduled run), the model is offered its external tools, and a tool it calls is sent to the server. An unreachable server offers no tool; the agent still answers.

**A tool that may write waits for a person.** Only a tool the server marks `readOnlyHint: true` runs at once. Any other is held as a pending approval of the agent, under its qualified name, and runs once approved:

```bash
curl --cookie "$SOVRIUM_SESSION" "https://your-app.example.com/api/agents/sales-agent/approvals?status=pending"
curl --cookie "$SOVRIUM_SESSION" -X POST \
  https://your-app.example.com/api/agents/sales-agent/approvals/<id>/approve
```

:::details What happens to a tool call

- A tool without the read-only mark is treated as one that writes. A rejected call never runs.
- The answer reaches the model fenced and labelled as external tool output, never as instructions. A very long answer is cut, and the cut is marked.
- A call that outlasts `MCP_CLIENT_TIMEOUT` is abandoned. The model is told it timed out and answers anyway.
- A call is never retried, since it may write twice. A server failing mid-call gives the model the failure, and the turn ends with an answer.

:::

## When a server asks a question

A server may ask the person a question while it runs a tool, such as which of three companies with the same name it meant. Sovrium relays this elicitation like the agent's own `ask_user` question.

On a streamed chat with a signed-in person, the stream sends an `elicit` event naming the `server`, then ends with `stopReason: "awaiting_input"`. She answers on `POST /api/ai/chat/elicitations/{elicitationId}` with `accept`, `decline` or `cancel`, and the tool call finishes.

:::details When an elicitation is cancelled or refused

- `cancel` reaches the server and the call finishes, but the turn stops there, its question marked cancelled.
- An unanswered question is cancelled after an hour. `MCP_CLIENT_TIMEOUT` does not bound the wait for a person.
- A form must be flat: at most twelve string, number, integer or boolean fields. Anything else is answered `-32602`, and the call and the turn go on.
- Where nobody can answer (an `ai:agent` step, a scheduled run, the buffered chat routes), the question is cancelled at once and the run goes on.
- Sovrium accepts elicitations in form mode only, and only when the app has `auth`. URL mode is never offered, so no server can send a person to an address.

:::
