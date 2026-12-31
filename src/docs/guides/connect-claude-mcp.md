# Connect an AI client over MCP

> Expose a Sovrium app as an MCP server and connect an AI client: enable the endpoint, mint an API key, and add an `mcpServers` entry.

Use when the person asks: "let my AI read my app's data", "connect Claude to my deployed CRM", "give an assistant read-only access to my tables".

## Operation

No operation ships for this yet: edit the config below, then set the variables where the server runs.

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

The endpoint is `/mcp`.

## 2. Mint a key

Create an account for the client, give it the lowest role that does the job, sign in as it and mint an API key. The key acts as that account on every call, so a `viewer` account makes a read-only client.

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

## Constraints

- Without an `auth` block, the server refuses to start.
- Never mint the key from an admin account, nor from your own. The client reads record content anyone with write access may have written, including text crafted to steer it; whatever that text talks it into, it can only do what the key's owner can do.
- The key goes in an `x-api-key` header. `Authorization: Bearer` is read as an OAuth access token, so an API key there gets `401`.
- To have an assistant edit a project on your own machine instead, see **Connect your AI to a project**. To connect Claude without a key, see **Connect Claude by signing in**.

## Prove it live

Ask the client to list your app's tables. It answers with live data.

## Next

- **MCP Overview**: every credential, transport and tool the server exposes.
- **Roles & RBAC**: the roles a key's owner can hold.
- **Connect Claude by signing in**: each person signs in, and Claude acts as them.
