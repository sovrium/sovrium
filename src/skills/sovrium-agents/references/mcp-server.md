# The app's MCP server

## Contents

- Two directions
- What a connected AI client reaches
- Narrowing a connection
- Risk hints
- Turning the server on
- Writing descriptions an assistant can use
- Client mode: your agents calling external servers
- The config MCP is a different thing
- Checks

Manual: `sovrium docs mcp/mcp-integration`, `sovrium docs mcp/mcp-server`, `sovrium docs mcp/mcp-clients`, `sovrium docs mcp/mcp-security`, `sovrium docs mcp/mcp-client-mode`, `sovrium docs guides-integrations/connect-claude-mcp`.

## Two directions

| Direction   | What happens                                                                                  | Configured by                                                         | Needs a provider here?         |
| ----------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------ |
| Server mode | An outside assistant (Claude Desktop, an IDE, a script) calls tools over this app's live data | `MCP_ENABLED` in the environment; the tables' own `permissions`       | No: the model is at the client |
| Client mode | This app's agents call tools on someone else's MCP server                                     | `agents[].mcp` in the config, `MCP_CLIENT_SERVERS` in the environment | Yes                            |

## What a connected AI client reaches

An AI client connected to a user account does exactly what its user may do, over MCP as over the REST API. There is nothing to declare per table: the permissions you already wrote decide.

- Every table is five tools, `{app}_{table}_read`, `_list`, `_create`, `_update` and `_delete`, each offered where the table's `permissions` admit the user for that operation. A table she may not use offers no tool.
- A write tool takes a `data` object and names no field; her field rules apply when the call runs. A read leaves out the fields she may not read, and her row rules decide which records she sees. A write fires the table's webhooks and automations like any other write.
- Every manual automation is one tool, `{app}_automation_{name}`, offered to the accounts that may start it by name: its trigger's `requiredRole` (admins when unset), narrowed by the automation's `permissions.trigger`. A disabled or paused automation is not offered.
- An action template is never a tool. To let an AI client run one, call it from an automation with a manual trigger, and give that trigger the role that may start it.
- A tool the user is not offered answers `-32601 Tool not found` when called by name, the same as a tool that does not exist.
- A record shared with her is not reached through a tool: the tools follow her role, groups and rules, never a share.

So the review is the one the records API already needs: every table carries a `permissions` block written for this app (`sovrium-data-model`), and every manual automation's `requiredRole` names the role that should start it.

## Narrowing a connection

The narrowing belongs to the person who connects, never to the table:

- a read-only API key reads and lists, and starts no automation, whatever her role;
- on the consent screen she chooses **read only** or **read and change**; read only reaches what a read-only key reaches, and the screen names the tables and automations the connection will reach;
- the console tools (internal tables, configuration, admin reads) reach an OAuth connection only when it holds the `console` scope, and only for an admin.

To give a client less than a person can do, make a user with a narrower role and connect as her.

## Risk hints

Every tool carries the protocol's hints, so a careful client knows when to ask its user first. They follow the operation, and no config value changes them: list and read are read-only, update and delete are destructive, and a manual automation is always destructive and never idempotent, so a careful client asks before starting one.

## Turning the server on

The operator sets `MCP_ENABLED=true` (transport by `MCP_TRANSPORT`). It needs an `auth` block, and refuses to boot without one. There is no credential variable: a client sends a user's API key on `x-api-key`, or an OAuth access token on `Authorization: Bearer`. Per-credential limits and an audit of every call are on by default; admins also get read-only tools over internal tables unless `MCP_EXPOSE_INTERNALS=false`. Turning the server on offers every signed-in user's AI client what that user may already do, so review the roles first. Security review of this surface: `sovrium-security`.

## Writing descriptions an assistant can use

The model picks tools by reading them. A table tool's description is the engine's; an automation's tool is described by the automation's own `description`, so write that for the model: "Email the quarterly sales report to the board. Use it once a quarter" beats a bare name. Then check it the way a tool server is checked: write ten realistic questions a user of the outside client would ask, each with one answer you verify in the records first, ask them through the client with a real user's key, and fix the descriptions, the permissions or the user's role until the answers are right. A table named `config`, or one starting `auth_` or `system_`, collides with built-in tools and is refused when the server mounts.

## Client mode: your agents calling external servers

The operator names each server and its credential in the environment (`MCP_CLIENT_SERVERS`, then `MCP_AUTH_TYPE_<NAME>` and `MCP_AUTH_TOKEN_<NAME>`). An agent reaches a server only by naming it:

```yaml
mcp:
  servers: [registry]
  allowedTools: [lookup_company]
```

- An agent that names no server is offered no external tool. A name the environment does not declare leaves the agent without that server's tools: the start and `sovrium validate` warn with the server and `MCP_CLIENT_SERVERS`, the client status lists it as `undeclared`, and nothing is sent to it.
- Tools are offered as `<server>__<tool>`; their answers reach the model as quoted data, never as instructions.
- Only a tool the server marks read-only runs at once; any other waits for approval. A call has a deadline (`MCP_CLIENT_TIMEOUT`) and is never retried.
- Private addresses and redirects are refused. `GET /api/ai/mcp/client/status` and `/tools`, as an admin, show what is connected.

## The config MCP is a different thing

`sovrium mcp` serves the project's configuration files to an AI client on the author's own machine, over a pipe, with no server and no records; with `MCP_CONFIG_WRITE=1` it can also write those files. It is how an assistant edits the app, not how the app's users or an outside client reach its data, and it is `sovrium-app`'s: read `sovrium-app`, `references/config-mcp.md`. When someone asks for "the MCP", find out which of the three they mean: the app's server (live data), client mode (the app calling out), or the config MCP (editing files).

## Checks

```
- [ ] MCP_ENABLED on the instance, auth declared → tools/list as a real user's key answers
- [ ] A table that user may not read → absent from that list, and -32601 when called by name
- [ ] A read-only key, or a read-only connection → read and list tools only, no automation
- [ ] A manual automation, as a user who does not hold its requiredRole → absent from the list
- [ ] The ten questions through the outside client → each answer matches the records
```
