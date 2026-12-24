# Troubleshooting: MCP Refusals

> The three refusals that stop a start with MCP turned on: a retired static token, a retired auth strategy, and an app with no sign-in.

Use when the person asks: "the server won't start since I turned MCP on", "it says the MCP static tokens were removed", "my AI client can't connect to /mcp any more", "what replaces MCP_TOKEN_ADMIN?".

These apply only with `MCP_ENABLED=true`. A leftover `MCP_TOKEN_*` on an instance without `/mcp` does not stop the start.

## Operation

No operation ships for this yet: the person's AI removes the retired variables, turns on API keys in the config, then the person creates a key.

```bash
unset MCP_TOKEN_ADMIN MCP_TOKEN_MEMBER MCP_TOKEN_VIEWER MCP_AUTH_STRATEGY
```

## Config

```yaml
auth:
  strategies:
    - type: emailAndPassword
  apiKeys: true
```

Sign in as the user whose role the client should have, create an API key, and send it on the **`x-api-key`** header, not `Authorization: Bearer`.

## "the MCP static tokens were removed"

```text
MCP_TOKEN_ADMIN is set, but the MCP static tokens were removed. They had no user
identity, so the row-level user_access tier never ran for a token-authenticated
caller. Issue an API key instead (app.auth.apiKeys) and present it on the
x-api-key header, then unset MCP_TOKEN_ADMIN.
```

- `MCP_TOKEN_ADMIN`, `MCP_TOKEN_MEMBER` and `MCP_TOKEN_VIEWER` no longer exist, and the server refuses to start while one is set with `MCP_ENABLED=true`.
- A key acts as its owner, checked on every call. Demote the user and their keys narrow with them; ban them and the keys stop working.

## Constraints

- `MCP_AUTH_STRATEGY=token names a strategy that no longer exists. /mcp now dispatches on the header a request carries: x-api-key is verified as an API key, Authorization: Bearer as an OAuth access token.` Unset the variable: `/mcp` accepts an API key and an OAuth token at the same time, picked from the header each request carries.
- `MCP_AUTH_STRATEGY=oauth2` is still accepted but does nothing, and will be removed.
- `MCP_ENABLED=true requires app.auth to be configured. Both MCP credentials — API keys and OAuth access tokens — are Better Auth plugins, so without app.auth nobody can authenticate to /mcp.` Add an `auth` block, or leave `MCP_ENABLED` off.

## Prove it live

The server starts with `MCP_ENABLED=true`, and a call to `/mcp` with the key on `x-api-key` answers with the tools the key's owner may use. Connecting a client end to end: **MCP Overview**.
