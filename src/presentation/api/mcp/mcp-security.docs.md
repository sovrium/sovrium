# Auth, RBAC and Rate Limiting

> An MCP connection is an authenticated user calling your data: the two credentials, how each is picked and refused, and the four layers every call passes through.

Use when the person asks: "is it safe to connect Claude to my app?", "can the assistant see more than I can?", "what happens to Claude's access when I ban someone?", "does the AI bypass my permissions?".

## Operation

No operation ships for this yet: the operator sets the environment variables below; each user creates their own key or connects their own client.

## Config

```bash
MCP_AUDIT_ENABLED=true        # record every tool call
MCP_RATE_LIMIT_PER_DAY=5000   # per credential
MCP_EXPOSE_INTERNALS=false    # hide auth and system tables from admins too
```

A tool call runs through the same role, field and row rules as the same request from a person's session. There is no AI bypass.

## Constraints on credentials

- `x-api-key`: a self-service API key, for scripts, CI jobs and anything non-interactive. `Authorization: Bearer`: an OAuth 2.1 access token, checked in-server, for desktop and IDE clients that can sign in.
- Both are live at once. The header picks the verifier, so one failing never falls back to the other.
- Both come from the auth layer, so `MCP_ENABLED=true` needs an `auth` block; without one the server refuses to boot.
- Refused with `401`: an API key on `Authorization: Bearer`. Send it on `x-api-key`, as everywhere else in the API.
- The server checks an access token itself, with no network call, so it works the same behind a proxy. The address a request names never changes the check.
- A leftover `MCP_TOKEN_ADMIN`, `MCP_TOKEN_MEMBER`, `MCP_TOKEN_VIEWER` or `MCP_AUTH_STRATEGY` refuses the boot. Unset them, enable API keys in `auth`, and create a key as a user holding the role the client needs.
- With `auth.passkeys.requireForAdmin` on, an admin's API key never reaches the admin-only tools; only an OAuth token authorised from a passkey session does. The key keeps every table, action and automation tool its owner's role allows.
- When the server is full, an MCP call ranks as its user's own action only with a token this server signed. Any other credential waits with page loads, and gives its place to them.

## Constraints on the user behind it

- Each credential belongs to a real user, whose role is read on every call. Demote someone and every key they hold narrows on the next call.
- Ban them and their API keys are refused on the next call, and work again once the ban is lifted. The ban also ends their OAuth connections: lifting it restores none, the person connects again.
- Signing out deactivates their OAuth access tokens at once; the connection itself outlives a sign-out (**Connecting Claude with OAuth**). Keys are hashed at rest, shown once, and revocable one by one.
- Four layers must all pass: `MCP_ENABLED` (is the server running?), role permissions (may this actor perform this operation?), field-level permissions (which columns appear in the schema and the result?), row-level rules (which records are visible?).
- A client does exactly what its account can do, and no more. A read-only key can only read and list, whatever its owner's role. A role never sees through a tool what it could not fetch over the API.

## Prove it live

Ban a user whose API key an assistant is using: its next call is refused. Lift the ban: the next call with that key works again.
