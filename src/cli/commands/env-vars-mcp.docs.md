# Environment Variables: MCP Server

> Open the app's MCP endpoint so an AI assistant can read and work with its data, and set its limits and audit trail.

Use when the person asks: "connect Claude to my app", "let my AI assistant read my records", "turn on MCP", "limit how often the AI may call the app".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
MCP_ENABLED=true
BASE_URL=https://crm.example.com   # the public https address
MCP_RATE_LIMIT_PER_MINUTE=60
```

## Constraints

- Off by default. Enabling it requires an `auth` block: the endpoint authenticates on the request's own header.
- `BASE_URL` must be the public `https` address people reach. An `http` address is refused unless its host is loopback. If `BASE_URL` is unset and the server listens beyond loopback, it starts and warns. A client that binds its token to a key (DPoP) signs each request for the server's address, so it needs `BASE_URL` on any server that is not local.
- `MCP_ENABLED` (default `false`): the master switch; the route is mounted only when true.
- `MCP_TRANSPORT` (default `streamable-http`): `streamable-http` mounts the route; `stdio` un-mounts it and reads no stdin.
- `MCP_MOUNT_PATH` (default `/mcp`): the route prefix under `streamable-http`. OAuth sign-in names this address as the resource, so after it changes each connected client signs in again.
- `MCP_RATE_LIMIT_PER_MINUTE` (default `60`) and `MCP_RATE_LIMIT_PER_DAY` (default `5000`): requests per credential.
- `MCP_AUDIT_ENABLED` (default `true`): logs every tool call to the audit trail.
- `MCP_EXPOSE_INTERNALS` (default `true`): exposes internal tables read-only to admin-equivalent roles (`admin` and the app's highest role).
- `MCP_CONFIRM_DESTRUCTIVE` (default `true`): accepted and no longer read; update, delete and automation tools are always marked destructive.

## Constraints on the local server

- `MCP_CONFIG_WRITE` (default `false`): `sovrium mcp` only. It offers the config write tools when the project is named explicitly; `files` keeps the whole-file tools listed. Inert on the HTTP route, which warns at boot.
- The retired strategy and static-token variables refuse the boot.
- Your own agents calling other servers use `MCP_CLIENT_SERVERS`, `MCP_CLIENT_TIMEOUT` and the per-server `MCP_AUTH_TYPE_{NAME}`, `MCP_AUTH_TOKEN_{NAME}`, `MCP_AUTH_HEADER_{NAME}`: see **Client Mode**.

## Prove it live

`curl -i https://crm.example.com/mcp` without a token answers `401`; an assistant connected through OAuth lists the app's tables as tools.
