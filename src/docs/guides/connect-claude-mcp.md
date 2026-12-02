# Connect an AI client over MCP

> Expose a Sovrium app as an MCP server and connect an AI client: enable the endpoint, mint an API key, and add an `mcpServers` entry.

Let an MCP client read and act on a deployed app's tables, automations and actions over HTTP, with an API key. To have an assistant edit a project on your own machine instead, see **Connect your AI to a project**.

## 1. Enable the MCP server

The server needs an `auth` block, and self-service keys:

```yaml
name: my-app
auth:
  strategies:
    - type: emailAndPassword
  apiKeys: true
```

Then turn it on:

```bash
export MCP_ENABLED=true
export MCP_TRANSPORT=streamable-http
sovrium start app.yaml
```

The endpoint is `/mcp`. Without an `auth` block, the server refuses to start.

## 2. Mint a key

Create an account for the client, give it the lowest role that does the job, sign in as it and mint an API key. The key acts as that account on every call, so a `viewer` account makes a read-only client.

:::details Why not mint the key from your own account

The client reads record content anyone with write access may have written, including text crafted to steer it. Whatever that text talks it into, it can only do what the key's owner can do. Never use an admin account.

:::

## 3. Point the client at it

Add an entry to your client's `mcpServers` configuration:

```json
{
  "mcpServers": {
    "my-app": {
      "url": "https://your-app.example.com/mcp",
      "transport": "http",
      "headers": { "x-api-key": "<your-api-key>" }
    }
  }
}
```

:::details When the client gets `401`

The key goes in an `x-api-key` header. `Authorization: Bearer` is read as an OAuth access token, so an API key there is rejected.

:::

## Verify

Ask the client to list your app's tables. It answers with live data.

## Next

- **MCP Integration**: every credential, transport and tool the server exposes.
- **Auth, Roles & RBAC**: the roles a key's owner can hold.
