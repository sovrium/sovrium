# Connected Apps

> The page and API where a signed-in user sees the apps and AI clients connected to their account, switches one between read only and read and change, and disconnects it.

Use when the person asks: "where do I see which apps are connected to my account?", "disconnect Claude", "make Claude read only again".

## Operation

No operation ships for this yet: the page and API below ship with any auth block.

## Config

```yaml
auth:
  strategies: [{ type: emailAndPassword }] # /oauth/connected-apps comes with sign-in
```

```bash
GET    /api/account/connected-apps        # { "connections": [ ... ] }
PATCH  /api/account/connected-apps/{id}   # { "access": "read" } answers the row
DELETE /api/account/connected-apps/{id}   # { "disconnected": true }
```

## What the page shows

- `/oauth/connected-apps` lists the clients the signed-in user connected, newest first: who vouches for each, when she connected it, when it last obtained access, and its role.
- When the server serves its AI tools (`MCP_ENABLED=true` on the default transport), each row says what it reaches: on a read-only connection the tables the account may read, on a read-and-change one every table the account can use and the manual automations it may start.
- In an app serving organisations, each row names the ones the client works in, and what it reaches there as the owner or member the user is, whichever organisation she works in herself. A client connected to several is one row, naming whatever it reaches in any of them.
- A signed-out visitor is sent to sign in and brought back; so is a request made with an API key. Reword it under `sovrium.oauthConnectedApps.<key>`.

## Constraints

- Each row says whether the client may read only or read and change. **Change access** changes it without reconnecting, from the client's next call, and asks first before allowing changes.
- **Disconnect** asks first, then ends the connection; connecting again shows the consent screen again.
- The operator's list (`GET /api/admin/mcp/clients`) shows the access and cannot change it.
- In the API each row carries `access`, `read` or `full`. Another user's connection, or an id that does not exist, answers the same `404`; another `access` value answers `400`.
- The library's `/api/auth/oauth2/delete-consent`, `/api/auth/oauth2/update-consent` and `/api/auth/oauth2/get-consent` are closed: use the page or its API, which end or change the tokens too. `/api/auth/oauth2/get-consents` still lists the user's own consents.

## Prove it live

`GET /api/account/connected-apps` with the user's session lists Claude after it connected; `DELETE` on its id answers `{ "disconnected": true }` and the row is gone.
