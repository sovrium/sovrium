# OAuth2 Token Refresh

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/`

## US-AUTOMATIONS-CONNECTIONS-TOKEN-REFRESH: OAuth2 Token Refresh

**As a** developer,
**I want to** have Sovrium automatically refresh expired OAuth2 access tokens,
**so that** my automations continue to work without manual re-authorization.

### Overview

OAuth2 access tokens have limited lifetimes. When an access token expires, Sovrium uses the stored refresh token to obtain a new access token from the provider's token URL. This happens transparently before automation execution.

### Failure Handling Contract

When a token refresh attempt fails, the response status determines whether
the stored token row is preserved or deleted:

| Status from `tokenUrl` | Meaning                                            | Sovrium action                                                                |
| ---------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------- |
| `2xx`                  | Refresh succeeded                                  | Update `access_token`/`refresh_token`, advance `expires_at`                   |
| `4xx` (e.g., 400, 401) | Refresh token revoked or invalid (`invalid_grant`) | **Delete** the token row — it can never recover; mark connection disconnected |
| `5xx` (e.g., 503, 504) | Provider is transiently unavailable                | **Keep** the token row — the next attempt may succeed; mark disconnected      |

Distinguishing 4xx (permanent) from 5xx (transient) failures matters: keeping
a revoked refresh token forever causes silent automation breakage on every
trigger; deleting on a transient 5xx loses recovery state unnecessarily and
forces re-authorization for what may be a 30-second outage.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                    | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-CONNECTION-065 | Expired access tokens are automatically refreshed using the stored refresh token                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-066 | Refreshed tokens (new access_token, optional new refresh_token) are stored encrypted                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-067 | Token refresh includes clientId and clientSecret via configured authenticationMethod                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-068 | Failed token refresh marks the connection as disconnected and logs the error                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-069 | Concurrent automations using the same connection do not trigger duplicate refresh requests                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-078 | The refresh actually fires a `grant_type=refresh_token` POST to `tokenUrl` (observable on the wire) and the new access token replaces the old one in storage | ✅     |
| APP-AUTOMATION-CONNECTION-079 | When `authenticationMethod: body`, credentials appear in form body and NOT in Authorization header                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-080 | Default `authenticationMethod` (header) sends `Authorization: Basic base64(id:secret)` and NO credentials in form body                                       | ✅     |
| APP-AUTOMATION-CONNECTION-081 | A 4xx refresh failure DELETES the token row (revoked refresh token cannot recover)                                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-082 | A 5xx refresh failure preserves the token row (transient outage, may recover)                                                                                | ✅     |
| APP-AUTOMATION-CONNECTION-083 | Concurrent triggers result in EXACTLY ONE `grant_type=refresh_token` POST (verifiable on the wire)                                                           | ✅     |

### Test-Mode Token Seeding (`connectionTokenSeed`, E2E harness only)

The refresh specs need a user whose stored token has already expired. That instruction is a boot
option of the E2E harness, never part of the app config: `startServerWithSchema(app, {
connectionTokenSeed })` takes a map keyed by connection `name`, and the harness token seeding
(`specs/fixtures/connection-token-seed.ts`), which the `signUp` fixture runs after creating a user,
reads it from there. The server never seeds connection tokens, in any environment, and a config
carrying a `_test` key on a connection's `props` is refused.

```ts
// Drives APP-AUTOMATION-CONNECTION-078..083 (token-refresh specs).
// Pre-seeds the user's stored token row with `expires_at < now()` so the very
// next automation trigger sees an expired token and fires a refresh-token
// POST against `tokenUrl`.
await startServerWithSchema(
  {
    name: 'test-app',
    connections: [
      {
        name: 'real-refresh-conn',
        type: 'oauth2',
        props: {
          scope: 'user',
          clientId: 'test-client-id',
          clientSecret: 'test-client-secret',
          authorizationUrl: 'https://provider.example.com/oauth/authorize',
          tokenUrl: 'https://provider.example.com/oauth/token',
          scopes: ['read'],
          redirectUri: 'https://myapp.example/api/connections/real-refresh-conn/callback',
        },
      },
    ],
  },
  {
    // every user gets a pre-expired seeded token
    connectionTokenSeed: { 'real-refresh-conn': { expired: true } },
    // Per-user variant for multi-user isolation specs:
    // connectionTokenSeed: { 'real-refresh-conn': { expiredFor: ['alice@example.com'] } },
  }
)
```

| Entry (per connection name) | Type       | Purpose                                                                                                                                 |
| --------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `expired`                   | `true`     | The seeder writes a non-sentinel token with `expires_at < now()` for every user. Drives single-user refresh-path specs.                 |
| `expiredFor`                | `string[]` | List of email addresses to pre-expire. Other users get the default sentinel-or-authorized seeder behavior. Drives cross-user isolation. |

### Implementation References

- **Schema**: `src/domain/models/app/connections/index.ts`
- **Token storage**: Encrypted in database with `expires_at` timestamp
- **Test token seeding**: `specs/fixtures/connection-token-seed.ts` (E2E
  harness, called from the `signUp` fixture) — honors the `connectionTokenSeed`
  boot option (`{ expired: true }` or `{ expiredFor: string[] }` per
  connection name) to drive the refresh path without
  waiting for natural expiry. Production safety: the server never seeds
  connection tokens; only the test harness writes these rows.
