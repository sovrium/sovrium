# Connecting a Client

> Pointing an assistant at a deployed app over HTTP: the configuration block every client shares, which header carries which credential, and the one request that proves the connection is really filtered.

Any MCP client connects to one endpoint at the server's mount path. It needs two values: the URL and the transport.

```json
{
  "mcpServers": {
    "sovrium": {
      "url": "https://your-app.example.com/mcp",
      "transport": "http"
    }
  }
}
```

Where this block lives depends on the client: a settings file, a project config, or a panel in its interface.

## Authenticating

The header you send picks the verifier. API keys and OAuth tokens both work at once, with nothing to switch.

### An API key

Use a key for a script or a CI job. Sign in as the user whose role the client should inherit, create a key, and send it on `x-api-key`.

```text
x-api-key: <your-api-key>
```

The key acts as its owner. Demoting or banning that user takes effect on the next call.

:::details When a request with a valid key answers `401`

- The key went on `Authorization: Bearer`. That header is the OAuth path, and a key is not an access token. Send it on `x-api-key`.

:::

### OAuth

Use OAuth for a client that can run a browser sign-in. Register the client once, then run the ordinary authorization-code flow. Registration needs an admin session, so send your login cookie:

```bash
curl -X POST 'https://your-app.example.com/api/auth/oauth2/register' \
  --header 'Content-Type: application/json' \
  --cookie "$SOVRIUM_SESSION" \
  --data '{
    "client_name": "Sovrium MCP",
    "redirect_uris": ["https://your-app.example.com/oauth/callback"],
    "grant_types": ["authorization_code", "refresh_token"],
    "token_endpoint_auth_method": "client_secret_post"
  }'
```

A call with no credential answers `401` with a `WWW-Authenticate: Bearer` header, so a compliant client can start the flow on its own.

:::details When a client registers itself

- A client that registers itself has no browser session yet, so the cookie route fails. Set `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true` to let any caller register, capped at 20 per minute per IP.
- It is off by default because the caller chooses its own `client_name`. Such a client is marked unverified on the consent screen, which leads with its redirect origin, not its name.

:::

## A local IDE over stdio

A local client launches `sovrium mcp`, not `sovrium start`:

```json
{
  "mcpServers": {
    "sovrium": {
      "command": "sovrium",
      "args": ["mcp", "--project", "/Users/me/apps/crm"]
    }
  }
}
```

This serves four read-only config tools, not your tables and automations, and needs no credential. **Your Config over MCP** covers it.

:::details When a client launched with `MCP_TRANSPORT=stdio` never answers

- `MCP_TRANSPORT=stdio` only removes the HTTP route. `sovrium start` never reads stdin. Launch `sovrium mcp` instead.

:::

## Verifying the connection

List the tools with a key:

```bash
curl -X POST 'https://your-app.example.com/mcp' \
  --header 'x-api-key: <your-api-key>' \
  --header 'Content-Type: application/json' \
  --header 'MCP-Protocol-Version: 2026-07-28' \
  --header 'Mcp-Method: tools/list' \
  --data '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list",
    "params": {
      "_meta": {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {}
      }
    }
  }'
```

The answer names the tools your credential may call. Run it again with a viewer's key: **two different lists prove role filtering is live.** A `200` with no tools means the key works but nothing declares `aiAccess`. A `401` means the credential is wrong.

:::details When a hand-written request answers `400`

- A real MCP client sends these headers itself. By hand, name the protocol revision in both the `MCP-Protocol-Version` header and `params._meta`, with the client's capabilities, and the method in `Mcp-Method`.
- `-32022`: no revision named. `-32602`: `_meta` lacks the capabilities. `-32020`: a header and the body disagree.
- A `tools/call` also needs an `Mcp-Name` header matching `params.name`.

:::
