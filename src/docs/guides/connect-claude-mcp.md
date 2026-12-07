# Connect an AI client over MCP

> Expose a Sovrium app as an MCP server and connect an AI client: enable the endpoint, mint an API key, and add an `mcpServers` entry.

Let an MCP client read and act on a deployed app's tables and automations over HTTP, with an API key. To have an assistant edit a project on your own machine instead, see **Connect your AI to a project**.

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

## Connect Claude by signing in

Claude can also connect without a key: each person signs in and Claude acts as them. Set `BASE_URL` to the app's public `https` address, then in Claude add a custom connector with that address followed by `/mcp`.

```bash
export MCP_ENABLED=true
export BASE_URL=https://crm.example.com
sovrium start app.yaml
```

Use exactly the address `BASE_URL` names. The app answers on its other names too (a `www` alias, your host's own name), but Claude only accepts the address its connector was added with. **MCP Integration** covers the consent screen and the connected apps page.

:::details When you move the app to a new domain
Change `BASE_URL` and restart. Existing connections stop with `401`, because their tokens name the old address. Each person removes the connector and adds it again with the new address.
:::

## Which Claude reaches which app

Claude on the web, the desktop app and mobile connect from Anthropic's servers. They reach only an app on a public `https` address, on port 443.

Claude Code runs on your machine, so it also reaches an app on `localhost` or on your private network. Add it with a key:

```bash
claude mcp add --transport http my-app http://localhost:3000/mcp --header "x-api-key: <your-api-key>"
```

:::details When Claude cannot reach the app

- The app runs on `localhost` or a private network. Use Claude Code from a machine that reaches it, or deploy the app on a public `https` address.
- The app limits outbound requests with `SOVRIUM_EGRESS_ALLOW_HOSTS`. Sign-in fetches Claude's metadata document, so add `claude.ai`.
- The app limits its API to listed networks with `auth.networkAccess`. Sign-in works, then every call from Anthropic's servers is refused. Add the addresses Anthropic publishes for its servers to the rule, or use Claude Code from an allowed network.
  :::

## List the app in Claude's directory

Claude's connector directory lists one app at one address, submitted by whoever runs it. Before you submit:

1. Deploy on a public `https` address with `BASE_URL` set and `MCP_ENABLED=true`. The address you submit is `BASE_URL` followed by `/mcp`.
2. Create a test account whose role reaches the tables the reviewers should see, with sample data.
3. Publish a privacy policy page and a support contact.
4. Connect from Claude on the web and from Claude Code, sign in, and call a tool.
5. Prepare the name, a one-line summary, a description, use cases and an icon for the submission form.

## Verify

Ask the client to list your app's tables. It answers with live data.

## Next

- **MCP Integration**: every credential, transport and tool the server exposes.
- **Auth, Roles & RBAC**: the roles a key's owner can hold.
- **Connect your AI to a project**: edit a project's config from an assistant on your machine.
