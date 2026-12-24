# MCP Overview

> Sovrium speaks the Model Context Protocol in both directions: server mode lets an assistant use your app, client mode lets your agents use someone else's tools. The two share a name and nothing else.

Use when the person asks: "let Claude use my app", "connect my AI assistant to my data", "turn on MCP", "can my agent use another company's tools?".

## Operation

No operation ships for this yet: the operator sets the environment variables below.

## Config

```bash
MCP_ENABLED=true # server mode: the route exists only when true
MCP_TRANSPORT=streamable-http
```

| Variable                    | Default           | Controls                                                                                       |
| --------------------------- | ----------------- | ---------------------------------------------------------------------------------------------- |
| `MCP_ENABLED`               | `false`           | Master switch of server mode                                                                   |
| `MCP_TRANSPORT`             | `streamable-http` | `streamable-http` mounts the route; `stdio` un-mounts it and serves nothing in its place       |
| `MCP_MOUNT_PATH`            | `/mcp`            | Route prefix under `streamable-http`; OAuth sign-in names this address as the resource         |
| `MCP_RATE_LIMIT_PER_MINUTE` | `60`              | Requests per minute, per credential                                                            |
| `MCP_RATE_LIMIT_PER_DAY`    | `5000`            | Requests per day, per credential                                                               |
| `MCP_AUDIT_ENABLED`         | `true`            | Record every tool call                                                                         |
| `MCP_EXPOSE_INTERNALS`      | `true`            | Give admins read-only tools over auth and system tables, and the admin read tools              |
| `MCP_CONFIRM_DESTRUCTIVE`   | `true`            | Accepted and no longer read: update, delete and automation tools are always marked destructive |

## Constraints on choosing a direction

- Ask where the model runs. An assistant that reads your data or files a record: **server mode**. An agent inside your app that searches the web or fetches a document from another server: **client mode** (**Client Mode**).
- Server mode turns tables into create, read, update and delete tools and makes manual automations callable. It needs no AI provider: the model runs at the client, so no API key or model setting is involved.
- Server mode is set by the operator, in the environment only; nothing in the schema turns it on. Client mode is declared by the schema author and needs an AI provider.
- An app can do both at once; the two configurations do not interact.
- A third surface belongs to neither: `sovrium mcp` serves a project's configuration to a client on your own machine over a pipe (**Your Config over MCP**). `MCP_TRANSPORT=stdio` never makes `sovrium start` read stdin.

## Constraints at boot

- Clients authenticate with an API key on `x-api-key` or an OAuth access token on `Authorization: Bearer`. Both work at once; there is no credential variable to set.
- Refused: `MCP_ENABLED=true` with no `auth` block in the config. Add one: API keys and OAuth tokens both come from it.
- Refused: a `MCP_TOKEN_*` variable still set, or `MCP_AUTH_STRATEGY` set to `token`. Those credentials were removed: unset them and use an API key or an OAuth token.

## Prove it live

With `MCP_ENABLED=true`, a `POST` to `https://your-app.example.com/mcp` with no credential answers `401` with a `WWW-Authenticate: Bearer` header, which is how a client starts its sign-in.
