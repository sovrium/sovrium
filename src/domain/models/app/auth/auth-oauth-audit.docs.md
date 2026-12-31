# OAuth Connection Audit Trail

> The audit log entries written when an app or AI client connects, is refused, changes access or is disconnected, and where a user's export lists her connections.

Use when the person asks: "who connected Claude and when?", "show the history of an AI client's access", "why was this connection ended?".

## Operation

No operation ships for this yet: read `/_admin/audit-log` filtered by the resource type **AI client**.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }] # the entries need no key of their own
```

## Entries

- `ai_client.connected`, by the user: she allows the client on the consent screen. `metadata.access` says what the Allow gave, `read` or `full`. A client signing in again under a consent that stands writes nothing.
- `ai_client.denied`, by the user: she refuses the client on the consent screen.
- `ai_client.access_changed`, by the user: she changes a connection's access on the connected apps page. `metadata.access` is the access from now on, `metadata.previousAccess` the one before. The same access writes nothing.
- `ai_client.refresh_refused`, by the system: the token endpoint refuses a refresh token it issued, because its connection has ended, and deletes it. A made-up token writes nothing, and a retry with the deleted one writes nothing more.
- `ai_client.disconnected`, by whoever acted (the user, the admin, or the automation named in `metadata.automation`): one entry per connection ended, none when there was none to end. If the entry cannot be written, the connection still ends and the server logs the failure.

## Constraints on `ai_client.disconnected`

- `metadata.cause` says why: `disconnected`, `operator`, `ban`, `unban`, `password_reset`, `password_change`, `password_set`, `two_factor_enabled`, `invitation_revoked` or `invitation_declined`.
- `invitation_revoked`: an administrator withdrew the invitation of an account that had already signed in another way, which bans it.
- `invitation_declined`: the invitation was declined from its link, which bans an account that signed in another way but has no way in left.

## Constraints on every entry

- All the entries about one account's connection to one client share one resource id, the id the console's AI clients list uses.
- Every entry names the client as the console does (`client`, `identifiedBy`, `redirectOrigin`) and the account by its id (`account`), never a token, a scope or the client's `client_id`.
- Signing out, a role change and account deletion write none. Entries outlive an erased account, with no address or name of hers and her id gone from the actor.
- Each MCP tool call in `system.ai_tool_calls` names its OAuth client's stored row id in `oauth_client_id`, empty for a call made with an API key.
- A user's data export (`GET /api/account/export`) lists her connected clients under `connectedApps` with `name`, `identifiedBy`, `redirectOrigin`, `connectedAt`, `lastActiveAt` and `access`. Her acts on them are in its `auditTrail`.

## Prove it live

Connect Claude, then open `/_admin/audit-log` filtered by **AI client**: one `ai_client.connected` entry with `metadata.access` `read`.
