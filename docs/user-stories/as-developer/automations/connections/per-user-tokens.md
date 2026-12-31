# Per-User Connection Tokens

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/`
> **API Routes**: `src/domain/models/api/connections/` — `GET /api/connections/:name/users`, `GET /api/connections/:name/status`, `POST /api/connections/:name/disconnect`

## US-AUTOMATIONS-CONNECTIONS-PER-USER-TOKENS: Per-User Connection Tokens

**As a** developer,
**I want to** configure per-user OAuth2 connections,
**so that** each authenticated user can connect their own external account and automations use the triggering user's token.

### Overview

When an OAuth2 connection is configured with `scope: user`, each end user independently authorizes with the external provider. Tokens are stored per user, ensuring complete isolation between users' external accounts.

This is essential for scenarios where automations act on behalf of individual users — for example, uploading files to a user's personal Google Drive, or posting to a user's own Slack workspace.

### Configuration

```yaml
connections:
  - name: user-google-drive
    type: oauth2
    props:
      scope: user
      clientId: $env.GOOGLE_CLIENT_ID
      clientSecret: $env.GOOGLE_CLIENT_SECRET
      authorizationUrl: https://accounts.google.com/o/oauth2/v2/auth
      tokenUrl: https://oauth2.googleapis.com/token
      scopes:
        - https://www.googleapis.com/auth/drive.file
      extraAuthParams:
        access_type: offline
        prompt: consent
```

### Token Storage

Per-user tokens are stored in the database with the following characteristics:

- **Primary key**: `(connection_name, user_id)` — one token set per user per connection
- **Encrypted at rest**: Access tokens and refresh tokens are encrypted using the same strategy as app-level tokens
- **Fields**: `access_token`, `refresh_token`, `expires_at`, `token_type`, `raw_response`
- **Isolation**: User A cannot read, use, or modify User B's tokens

### Connection Status Per User

Each user has an independent connection status:

| Status         | Meaning                                                  |
| -------------- | -------------------------------------------------------- |
| `disconnected` | User has not yet authorized (no tokens stored)           |
| `connected`    | Valid tokens exist for this user                         |
| `expired`      | Access token expired AND refresh token failed or missing |

The connection status endpoint (`GET /api/connections/{name}/status`) returns the status for the authenticated user when `scope: user`.

### Automation Token Injection

When an automation runs and references a `scope: user` connection:

1. The automation identifies the triggering user (e.g., from webhook auth, form submission, manual trigger)
2. The triggering user's token is retrieved for the referenced connection
3. If the token is expired, a refresh is attempted using the user's refresh token
4. If no token exists or refresh fails, the automation step fails with a clear error

### Admin Visibility

- Admins can see **which users** have connected (user ID, connection name, status, last used)
- Admins **cannot** see or use individual users' tokens
- Admins can revoke a user's connection (deletes their stored tokens)

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                           | Status |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-070 | Per-user tokens stored encrypted in database keyed by user ID + connection name                                                                                                                     | ✅     |
| APP-AUTOMATION-CONNECTION-071 | User A cannot access or use User B's stored tokens                                                                                                                                                  | ✅     |
| APP-AUTOMATION-CONNECTION-072 | Connection status endpoint returns per-user status (connected/disconnected/expired)                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-073 | Automations triggered by a user automatically use that user's token for scope: user connections                                                                                                     | ✅     |
| APP-AUTOMATION-CONNECTION-074 | Admin can see which users have connected but not their token values                                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-075 | User can disconnect their own account (revoke and delete stored tokens)                                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-076 | If user's token expires and refresh fails, only that user's automations fail                                                                                                                        | ✅     |
| APP-AUTOMATION-CONNECTION-077 | Automation fails with clear error if triggering user has no token for a scope: user connection                                                                                                      | ✅     |
| APP-AUTOMATION-CONNECTION-091 | When TWO users authorize the same scope: user connection, exactly TWO distinct token rows exist with distinct `user_id` values matching the auth user IDs                                           | ✅     |
| APP-AUTOMATION-CONNECTION-092 | Alice's trigger and Bob's trigger of the same automation each inject the triggering user's distinct access token in the outbound `Authorization: Bearer` header (verifiable on the wire)            | ✅     |
| APP-AUTOMATION-CONNECTION-093 | `GET /api/connections/:name/users` returns one entry per authorized user, with shape `{ userId, status, ... }` and NO token fields (`accessToken`, `refreshToken`, `access_token`, `refresh_token`) | ✅     |
| APP-AUTOMATION-CONNECTION-094 | Non-admin call to the users-list endpoint returns 404 (Sovrium enumeration-prevention rule, not 403)                                                                                                | ✅     |
| APP-AUTOMATION-CONNECTION-095 | When User A's refresh fails (4xx invalid_grant), User B's token row is byte-for-byte unchanged AND User B can still trigger and succeed                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-111 | The connected-users listing resolves every row's role in one query, not one query per connected user                                                                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/connections/props.ts` (`scope` field on `OAuth2PropsSchema`)
- **Parent story**: [US-AUTOMATIONS-CONNECTIONS-OAUTH2-FLOW](oauth2-flow.md)
- **Token storage table**: `connection_tokens` (connection_name, user_id, encrypted tokens)
