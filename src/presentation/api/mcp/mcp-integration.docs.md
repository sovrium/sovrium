# MCP Overview

> Sovrium speaks the Model Context Protocol in both directions, and the two directions are unrelated pieces of configuration that happen to share a name.

In server mode, assistants connect to your app and call tools over your data. In client mode, your own agents call tools on someone else's server. Server mode is off until the operator turns it on.

```bash
MCP_ENABLED=true
MCP_TRANSPORT=streamable-http
```

| Direction       | What happens                                                                 | Configured by     | Needs a model on this side?        |
| --------------- | ---------------------------------------------------------------------------- | ----------------- | ---------------------------------- |
| **Server mode** | External clients connect to your app and call generated tools over your data | Operator, via env | No: the model lives at the client  |
| **Client mode** | Your own agents call tools hosted on someone else's MCP server               | Schema author     | Yes: a provider must be configured |

## Server mode

Server mode turns tables into create, read, update and delete tools, and makes manual automations and action templates callable. **It needs no AI provider**: the model runs at the client, so no API key or model setting is involved.

Nothing in the schema turns it on. `aiAccess` declares which tables are eligible; the environment opens the route.

| Variable                    | Default           | Purpose                                                                                                                             |
| --------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `MCP_ENABLED`               | `false`           | Master switch. The route exists only when `true`                                                                                    |
| `MCP_TRANSPORT`             | `streamable-http` | `streamable-http` mounts the route; `stdio` un-mounts it and serves nothing in its place. A local client uses `sovrium mcp` instead |
| `MCP_MOUNT_PATH`            | `/mcp`            | Route prefix under `streamable-http`                                                                                                |
| `MCP_RATE_LIMIT_PER_MINUTE` | `60`              | Requests per minute, per credential                                                                                                 |
| `MCP_RATE_LIMIT_PER_DAY`    | `5000`            | Requests per day, per credential                                                                                                    |
| `MCP_AUDIT_ENABLED`         | `true`            | Record every tool call                                                                                                              |
| `MCP_EXPOSE_INTERNALS`      | `true`            | Give admins read-only tools over auth and system tables, and the admin read tools                                                   |
| `MCP_CONFIRM_DESTRUCTIVE`   | `true`            | Mark deletes and non-idempotent calls as needing confirmation                                                                       |

Clients authenticate with an API key on `x-api-key` or an OAuth access token on `Authorization: Bearer`. Both work at once, and there is no credential variable to set.

:::details When the server refuses to boot with MCP on

- `MCP_ENABLED=true` with no `auth` block in the config. Add one: API keys and OAuth tokens both come from it.
- A `MCP_TOKEN_*` variable is still set, or `MCP_AUTH_STRATEGY` is `token`. Those credentials were removed. Unset them and use an API key or an OAuth token.

:::

## Which direction you want

Ask where the model runs. To have an assistant read your data or file a record, you want **server mode**. To have an agent inside your app search the web or fetch a document, you want **client mode**.

An app can do both at once. The two configurations do not interact.

A third surface belongs to neither: `sovrium mcp` serves a project's configuration, read-only, to a client on your own machine over a pipe. **Your Config over MCP** describes it.
