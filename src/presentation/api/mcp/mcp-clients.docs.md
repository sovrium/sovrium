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

A client that shows connectors by name reads the app's display name (else its name), its description, its address and the icons of its favicon set. Icons are listed only for an app served over https that declares its own favicon. The protected-resource document names the app the same way.

The endpoint speaks the current protocol revision, `2026-07-28`, and the older ones clients still ship: `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`. An older client opens with `initialize` and gets its answer in its own revision. It sees the same tools and gets the same refusals as a current client holding the same credential.

:::details What an older client should expect

- No session is opened. Every request stands alone, so there is no `Mcp-Session-Id` header to send back.
- A `GET` returns an event stream that carries nothing. A `DELETE` answers `405`, because there is no session to end.
- A revision the server does not know is answered with `2025-11-25`. The client then decides whether it can follow.

:::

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

Use OAuth for Claude and any client that signs you in through a browser. The client then acts as you, with your role, on the tables your app opens to AI.

1. In Claude, add a custom connector with `https://your-app.example.com/mcp`.
2. Sign in to the app in the window Claude opens.
3. Check the consent screen, choose **Read only** or **Read and change**, then click **Allow**.

Claude identifies itself by the address of its metadata document, so nothing is registered beforehand. Clients that still speak an older protocol revision connect the same way.

A read-only client is offered only the tools that change nothing, as a read-only API key is. Change it later on `/oauth/connected-apps` with **Change access**, without reconnecting: the client sees the change on its next call.

The client stays connected when you sign out. To end it, open `/oauth/connected-apps` in the app and click **Disconnect** beside it. Its next call is refused, and so is its next refresh.

A ban, a password reset, turning on two-step verification and deleting the account end every connection the same way. A plain password change does not.

An admin sees every connection on the console's MCP page, under **Connected AI clients**, and can end one there. The person can connect again; to stop that, ban the account.

Claude lists your app's tools. Over OAuth it is not offered the operator console's tools (`{app}_admin_*`, `{app}_auth_*`, `{app}_system_*` and `{app}_config_*`), even for an administrator, whose client may still call one by name. An administrator who wants them listed asks for the `console` scope when her client authorises, or connects with an API key, which lists them as before.

To have the console's tools listed too (people, sign-ins, activity and settings, all read only), configure the client to ask for the `console` scope, for example `openid offline_access console`. Any client may ask for it, one registered before this release included, without registering again. A metadata document may list it among its scopes: the client is accepted, and listing it grants nothing until an authorisation asks for it. A client that asks for no scope never gets it, and a refresh never adds it: connect again asking for it. The consent screen says what it lists, and tells an account that is not an administrator it adds nothing. The scope lists tools; it grants nothing your account could not already read.

:::details What the operator needs first

- `MCP_ENABLED=true`.
- `BASE_URL` set to the app's public `https` address.
- A sign-in page (`auth.loginPage`, `/login` by default).
- At least one table the signed-in account may read or write. With none, the client connects and lists no tools.
- With `SOVRIUM_EGRESS_ALLOW_HOSTS` set, add the host of each client's document: `claude.ai` for Claude.
- A call with no credential answers `401` with a `WWW-Authenticate: Bearer` header, which is how a client starts the sign-in.

:::

:::details When sign-in stops with `invalid_client`

- The client's metadata document could not be read, answered with a redirect, is not JSON or is larger than 5 KiB, or names another address. The client's maker has to fix it.
- A redirect the document does not list stops on the error page with `invalid_redirect` instead.
- A document on a private network is refused even with `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`. List its host and port in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.

:::

:::details When a client cannot identify itself by a document

- Register it once with an admin session:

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

- Or set `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true` to let it register itself, capped at 20 per minute per IP. Such a client shows as unverified on the consent screen.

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

The answer names the tools your credential may call. Run it again with a viewer's key: **two different lists prove role filtering is live.** A `200` with no tools means the key works but its account may use no table and start no automation. A `401` means the credential is wrong.

:::details When a hand-written request answers `400`

- A real MCP client sends these headers itself. By hand, name the protocol revision in both the `MCP-Protocol-Version` header and `params._meta`, with the client's capabilities, and the method in `Mcp-Method`.
- `-32022`: no revision named. `-32602`: `_meta` lacks the capabilities. `-32020`: a header and the body disagree.
- A `tools/call` also needs an `Mcp-Name` header matching `params.name`.

:::
