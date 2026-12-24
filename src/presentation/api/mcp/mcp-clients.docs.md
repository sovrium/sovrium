# Connecting a Client

> Point an assistant at a deployed app over HTTP: the configuration block every client shares, the protocol revisions it may speak, and the request that proves the connection is filtered by role.

Use when the person asks: "connect Cursor to my app", "add my app to my AI assistant", "how do I check the assistant only sees what it should?", "my client gets 400".

## Operation

No operation ships for this yet: put the block below in the client's settings, with `MCP_ENABLED=true` on the server. Then authenticate it with an API key (**Connecting with an API Key**) or OAuth (**Connecting Claude with OAuth**).

## Config

```json
{ "mcpServers": { "sovrium": { "url": "https://your-app.example.com/mcp", "transport": "http" } } }
```

## Constraints on the client

- The URL is the server's mount path (`MCP_MOUNT_PATH`, `/mcp` by default). Where the block lives depends on the client: a settings file, a project config, or a panel in its interface.
- A client that shows connectors by name reads the app's display name (else its name), its description, its address and the icons of its favicon set. Icons are listed only for an app served over https that declares its own favicon. The protected-resource document names the app the same way.
- The endpoint speaks the current revision, `2026-07-28`, and the older ones clients still ship: `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`. An older client opens with `initialize`, gets its answer in its own revision, and sees the same tools and refusals as a current one holding the same credential.
- An older client gets no session: every request stands alone, with no `Mcp-Session-Id` to send back. A `GET` returns an event stream that carries nothing; a `DELETE` answers `405`.
- A revision the server does not know is answered with `2025-11-25`; the client decides whether it can follow.

## Constraints on a hand-written request

- A real MCP client sends these headers itself. By hand, name the protocol revision in both the `MCP-Protocol-Version` header and `params._meta`, with the client's capabilities, and the method in `Mcp-Method`. Missing any, the request answers `400`.
- `-32022`: no revision named. `-32602`: `_meta` lacks the capabilities. `-32020`: a header and the body disagree.
- A `tools/call` also needs an `Mcp-Name` header matching `params.name`.

## Prove it live

```bash
curl -X POST 'https://your-app.example.com/mcp' -H 'x-api-key: <your-api-key>' \
  -H 'Content-Type: application/json' -H 'MCP-Protocol-Version: 2026-07-28' -H 'Mcp-Method: tools/list' \
  --data '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

The answer names the tools that credential may call. Run it again with a viewer's key: two different lists prove role filtering is live. A `200` with no tools means the key works but its account may use no table and start no automation. A `401` means the credential is wrong.
