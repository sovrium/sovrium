# Connecting with an API Key

> Connect a script, a CI job or an IDE to the app with an API key, and connect a local editor to your config files over a pipe instead.

Use when the person asks: "connect my script to the app's MCP", "my CI job needs to read records", "I get 401 with a valid key", "connect VS Code to my project".

## Operation

No operation ships for this yet: sign in as the user whose role the client should inherit, create an API key, and send it on `x-api-key`.

## Config

```json
{
  "mcpServers": {
    "sovrium": {
      "url": "https://your-app.example.com/mcp",
      "headers": { "x-api-key": "<your-api-key>" }
    }
  }
}
```

## Constraints on the key

- The key acts as its owner. Demoting or banning that user takes effect on the next call.
- Refused with `401`: a key sent on `Authorization: Bearer`. That header is the OAuth path, and a key is not an access token. Send it on `x-api-key`.
- A read-only key is offered only the tools that change nothing, whatever its owner's role.
- An API key lists the console's tools to an administrator without any scope. With `auth.passkeys.requireForAdmin` on, an admin's key never reaches the admin-only tools.

## Constraints on a local editor

- A local client launches `sovrium mcp`, not `sovrium start`, in its config: `{ "command": "sovrium", "args": ["mcp", "--project", "/Users/me/apps/crm"] }`.
- That serves four read-only config tools, not your tables and automations, and needs no credential. **Your Config over MCP** covers it.
- A client launched with `MCP_TRANSPORT=stdio` never answers: that variable only removes the HTTP route, and `sovrium start` never reads stdin. Launch `sovrium mcp` instead.

## Prove it live

Send `tools/list` with the key (**Connecting a Client**): a `200` lists the tools its owner may call; the same key on `Authorization: Bearer` answers `401`.
