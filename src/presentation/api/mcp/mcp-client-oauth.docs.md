# Connecting Claude with OAuth

> Connect Claude, or any client that signs you in through a browser, so it acts as you: what the operator sets up first, read-only or read-and-change access, and how a connection ends.

Use when the person asks: "connect Claude to my app", "add my app as a connector in Claude", "let Claude only read my data", "disconnect Claude from my app".

## Operation

No operation ships for this yet: the operator sets the variables below; then, in Claude, add a custom connector with `https://your-app.example.com/mcp`, sign in to the app in the window Claude opens, choose **Read only** or **Read and change** on the consent screen, and click **Allow**.

## Config

```bash
MCP_ENABLED=true
BASE_URL=https://your-app.example.com # the app's public https address
SOVRIUM_EGRESS_ALLOW_HOSTS=claude.ai # only if you already restrict outbound hosts
```

## Constraints on what the operator needs first

- A sign-in page (`auth.loginPage`, `/login` by default).
- At least one table the signed-in account may read or write. With none, the client connects and lists no tools.
- With `SOVRIUM_EGRESS_ALLOW_HOSTS` set, add the host of each client's metadata document: `claude.ai` for Claude.
- A call with no credential answers `401` with a `WWW-Authenticate: Bearer` header, which is how a client starts the sign-in.
- Claude identifies itself by the address of its metadata document, so nothing is registered beforehand. Clients on an older protocol revision connect the same way.

## Constraints on the connection

- The client acts as you, with your role, on the tables your app opens to AI.
- A read-only connection is offered only the tools that change nothing. Change it on `/oauth/connected-apps` with **Change access**, without reconnecting: the client sees it on its next call.
- Signing out does not end the connection. **Disconnect** beside it on `/oauth/connected-apps` does: its next call and its next refresh are refused.
- A ban, a password reset, turning on two-step verification and deleting the account end every connection the same way, and so does signing out of your other devices. A plain password change does not. Lifting a ban restores nothing: the person connects again.
- An admin sees every connection on the console's MCP page, under **Connected AI clients**, and can end one there. The person can connect again; to stop that, ban the account.
- Over OAuth the console's tools are not listed, even to an administrator, without the `console` scope (**The Console Scope over OAuth**).

## Prove it live

Ask Claude to list the app's records: it answers what your account can read. Click **Disconnect** on `/oauth/connected-apps` and ask again: the call is refused.
