# Client Mode Servers and Status

> Why an external MCP server is refused at boot or never dialled, and the two admin routes that show each server's state and tools without prompting a model.

Use when the person asks: "my agent doesn't see the registry tools", "is the CRM server connected?", "the app won't start after I added an MCP server", "which tools does the external server offer?".

## Operation

No operation ships for this yet: an admin reads the routes below.

## Config

```bash
curl --cookie "$SOVRIUM_SESSION" https://your-app.example.com/api/ai/mcp/client/status
curl --cookie "$SOVRIUM_SESSION" https://your-app.example.com/api/ai/mcp/client/tools
```

## Constraints at boot

- Refused: a name that is not lowercase kebab-case, the same name twice, an address that is not http(s), an unknown auth type.
- Refused: a `bearer` or `header` type with no token, or a `header` type with no header name.
- Refused: a position-only variable such as `MCP_AUTH_TOKEN_1`. A bare URL entry is named `server-1`, `server-2`, and so on: use `MCP_AUTH_TOKEN_SERVER_1`.
- Each refusal names the variable to fix and never prints a credential.

## Constraints on dialling

- A loopback, private-network or link-local address, or a name resolving to one, is refused before anything is sent. Set `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` for a server on your own network.
- A server that answers with a redirect is reported in error. Redirects are never followed.
- Sovrium connects in the background after boot. An unreachable server is retried on a later read, at most every thirty seconds, so one that starts late is picked up without a restart.

## Constraints on the routes

- Only an admin reads them; anyone else gets `404`, and an app without `auth` has no admin to read them. With no server declared, both answer `404` with `{ "enabled": false }`.
- The status answers `{ "enabled": true, "servers": [...] }`, each server with `name`, `url`, `authType`, `status` and, when connected, `toolCount`.
- `connected`: the session is open; `toolCount` says how many tools the server listed. `unavailable`: the server could not be reached; `reason` says why. `refused`: the address was refused before anything was sent; `reason` says why. `error`: the server answered, but not as an MCP server (a redirect, an error).
- The tools route lists each connected server's tools with their name, description and argument schema.
- Neither shows a token: the status carries the auth type and header name only, and server errors are scrubbed of the credential.

## Prove it live

The status route answers `"status": "connected"` with a `toolCount` for each reachable server, and its answer holds no token.
