# Connect Claude by signing in

> Connect Claude to a deployed Sovrium app without an API key: each person signs in, and Claude acts as them; which Claude reaches which app, and how to list the app in Claude's directory.

Use when the person asks: "add my app as a connector in Claude", "Claude cannot reach my app", "list my app in Claude's directory", "I moved my app to a new domain and Claude stopped working".

## Operation

No operation ships for this yet: set the variables below where the server runs.

## Turn it on

```bash
export MCP_ENABLED=true
export BASE_URL=https://crm.example.com
sovrium start app.yaml
```

In Claude, add a custom connector with that address followed by `/mcp`: `https://crm.example.com/mcp`. **Connecting Claude with OAuth** covers the consent screen and the connected apps page.

## Constraints

- Use exactly the address `BASE_URL` names. The app answers on its other names too (a `www` alias, your host's own name), but Claude only accepts the address its connector was added with.
- Moving to a new domain: change `BASE_URL` and restart. Existing connections stop with `401`, because their tokens name the old address. Each person removes the connector and adds it again with the new address.

## Constraints on which Claude reaches which app

- Claude on the web, the desktop app and mobile connect from Anthropic's servers. They reach only an app on a public `https` address, on port 443.
- Claude Code runs on your machine, so it also reaches an app on `localhost` or on your private network. Add it with a key: `claude mcp add --transport http my-app http://localhost:3000/mcp --header "x-api-key: <your-api-key>"`.
- An app on `localhost` or a private network: use Claude Code from a machine that reaches it, or deploy the app on a public `https` address.
- An app that limits outbound requests with `SOVRIUM_EGRESS_ALLOW_HOSTS`: sign-in fetches Claude's metadata document, so add `claude.ai`.
- An app that limits its API to listed networks with `auth.networkAccess`: sign-in works, then every call from Anthropic's servers is refused. Add the addresses Anthropic publishes for its servers to the rule, or use Claude Code from an allowed network.

## List the app in Claude's directory

Claude's connector directory lists one app at one address, submitted by whoever runs it. Before you submit:

1. Deploy on a public `https` address with `BASE_URL` set and `MCP_ENABLED=true`. The address you submit is `BASE_URL` followed by `/mcp`.
2. Create a test account whose role reaches the tables the reviewers should see, with sample data.
3. Publish a privacy policy page and a support contact.
4. Connect from Claude on the web and from Claude Code, sign in, and call a tool.
5. Prepare the name, a one-line summary, a description, use cases and an icon for the submission form.

## Prove it live

From Claude, sign in through the connector and ask it to list your app's tables. It answers with the data your role can read.

## Next

- **Connect an AI client over MCP**: the API-key route, for any MCP client.
- **MCP Overview**: every credential, transport and tool the server exposes.
