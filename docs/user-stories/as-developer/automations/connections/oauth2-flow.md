# OAuth2 Authorization Code Flow

> **Feature Area**: Automations - Connections
> **Schema**: `src/domain/models/app/connections/`

## US-AUTOMATIONS-CONNECTIONS-OAUTH2-FLOW: OAuth2 Authorization Code Flow

**As a** developer,
**I want to** configure OAuth2 authorization code flow connections,
**so that** my automations can authenticate with third-party APIs that require user consent (e.g., Google, GitHub, Slack).

### Overview

The OAuth2 authorization code flow is a multi-step process: the user is redirected to the provider's authorization URL, grants consent, and is redirected back with an authorization code. Sovrium exchanges this code for an access token (and optional refresh token) at the provider's token URL.

PKCE is on unless a connection opts out: a connection that names no `pkce` method uses S256, so a code verifier and challenge are generated during the authorization request to protect against interception attacks. `pkce: none` turns it off for a provider that refuses a code challenge (APP-AUTOMATION-CONNECTION-114).

### Connection Scope

OAuth2 connections support a `scope` field (`app` or `user`) that controls who can initiate the authorization flow and how tokens are stored:

| Scope  | Who Can Authorize      | Token Storage     | Use Case                                    |
| ------ | ---------------------- | ----------------- | ------------------------------------------- |
| `app`  | Admin only             | Single shared set | Company Slack bot, shared Google Drive      |
| `user` | Any authenticated user | Per-user          | Personal Google Drive, individual calendars |

**Default**: `app` (when `scope` is omitted).

#### App-Level Scope (`scope: app`)

```yaml
# Admin connects once, token shared by all automations
connections:
  - name: company-slack
    type: oauth2
    props:
      scope: app
      clientId: $env.SLACK_CLIENT_ID
      clientSecret: $env.SLACK_CLIENT_SECRET
      authorizationUrl: https://slack.com/oauth/v2/authorize
      tokenUrl: https://slack.com/api/oauth.v2.access
      scopes:
        - chat:write
        - channels:read
```

- Only users with `admin` role can call `GET /api/connections/{name}/authorize`
- One set of tokens stored for the connection (not per-user)
- All automations share the same access token — including the ones with no user behind them (cron, unauthenticated webhooks, approval resume)
- Non-admin users receive `404 Not Found` (Sovrium security convention: no 403)
- See [US-AUTOMATIONS-CONNECTIONS-APP-SCOPED-TOKENS](app-scoped-tokens.md) for the shared-token store, the actor-less injection path, and the upgrade path for installations that connected before it existed

#### User-Level Scope (`scope: user`)

```yaml
# Each end user connects their own account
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
```

- Any authenticated user can call `GET /api/connections/{name}/authorize`
- Tokens stored per user (keyed by user ID + connection name)
- Automations triggered by a user inject that user's personal token
- See [US-AUTO-CONNECTIONS-007](per-user-tokens.md) for detailed per-user token behavior

### Flow

```
1. Developer configures OAuth2 connection in app.yaml (with scope: app or user)
2. Client calls GET /api/connections/{name}/authorize
3. Server checks authorization:
   - scope: app → requires admin role (non-admin gets 404)
   - scope: user → requires any authenticated user (unauthenticated gets 401)
4. Client receives authorization URL and opens it in a browser
5. User grants consent on provider's page (Google, Facebook, LinkedIn, etc.)
6. Provider redirects to GET /api/connections/{name}/callback?code=...&state=...
7. Sovrium validates state, exchanges code for access_token + refresh_token at tokenUrl
8. Tokens are stored securely in database (encrypted at rest):
   - scope: app → single row for the connection
   - scope: user → row per user, keyed by user ID + connection name
9. Automations use the connection name to inject the access token into requests
```

> **Headless by design**: No Sovrium pages or UI are required. The authorize endpoint
> returns a URL; the consent screen is on the provider's domain. The callback is a
> server-side API route. This works from any HTTP client — curl, CLI, scripts, or a frontend.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                   | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-CONNECTION-020 | Authorization URL is constructed with clientId, scopes, redirectUri, and state parameter                                                                                                                                                    | ✅     |
| APP-AUTOMATION-CONNECTION-021 | PKCE code_challenge is included in authorization URL when pkce is S256 or plain                                                                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-022 | Callback endpoint receives authorization code and validates state parameter                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-023 | Token exchange sends code, redirectUri, clientId, clientSecret to tokenUrl                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-CONNECTION-024 | PKCE code_verifier is included in token exchange when pkce is S256 or plain                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-CONNECTION-025 | Access token and refresh token are stored encrypted in database                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-026 | extraAuthParams are appended as query parameters to the authorization URL                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-027 | extraTokenParams are included in the token exchange request body                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-CONNECTION-028 | audience parameter is included in both authorization and token requests when configured                                                                                                                                                     | ✅     |
| APP-AUTOMATION-CONNECTION-029 | Connection status reflects whether tokens have been obtained (connected vs disconnected)                                                                                                                                                    | ✅     |
| APP-AUTOMATION-CONNECTION-030 | `scope: app` connections require admin role to call `/api/connections/{name}/authorize`                                                                                                                                                     | ✅     |
| APP-AUTOMATION-CONNECTION-031 | `scope: user` connections allow any authenticated user to call authorize endpoint                                                                                                                                                           | ✅     |
| APP-AUTOMATION-CONNECTION-032 | `scope: user` stores tokens per authenticated user (not shared)                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-033 | `scope: user` automations triggered by a user inject that user's personal token                                                                                                                                                             | ✅     |
| APP-AUTOMATION-CONNECTION-034 | Unauthenticated requests to authorize endpoint return 401                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-CONNECTION-035 | Non-admin requests to `scope: app` authorize endpoint return 404 (Sovrium convention)                                                                                                                                                       | ✅     |
| APP-AUTOMATION-CONNECTION-096 | The token exchange POST body is observable on the wire and carries `grant_type=authorization_code`, the exact `code` from the callback, the configured `redirect_uri`, and credentials in the location prescribed by `authenticationMethod` | ✅     |
| APP-AUTOMATION-CONNECTION-097 | When the trigger explicitly allows `requiredRole: member`, a member-triggered automation returns 200 (not 403) and the outbound `Authorization: Bearer` carries that member's stored access token                                           | ✅     |
| APP-AUTOMATION-CONNECTION-036 | A custom top-role operator (`engineer`, level 80) is admitted on a `scope: app` authorize (302 to the provider) while a `member` and an anonymous caller still receive 404. The admin guard is tier-aware, not a literal `role === 'admin'` | ✅     |
| APP-AUTOMATION-CONNECTION-100 | On a custom-role app, an unauthenticated caller to the `scope: app` authorize endpoint receives 401                                                                                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-114 | A connection that names no `pkce` method uses S256, sending the challenge and redeeming the code with its verifier; only `pkce: none` sends neither                                                                                         | ✅     |
| APP-AUTOMATION-CONNECTION-132 | A consent's callback presented with no session is answered 401 and leaves the consent usable, so the admin who started it still completes it afterwards                                                                                     | ✅     |
| APP-AUTOMATION-CONNECTION-174 | A token exchange that cannot reach the token endpoint answers 502 `token_exchange_failed` with no `detail`, carrying none of the network error text, and stores no token                                                                    | ✅     |
| APP-CONNECTION-KEYID-001      | A token written under one key reports a key mismatch under another, not "user has no stored token"                                                                                                                                          | ✅     |
| APP-CONNECTION-KEYID-002      | Legacy `v1:` envelopes still decrypt under the correct key                                                                                                                                                                                  | ✅     |
| APP-CONNECTION-KEYID-003      | Boot warns, with a count, when stored tokens carry a foreign key id, and still comes up                                                                                                                                                     | ✅     |

### A failed token exchange names the failure, never the error text (`-174`)

When the callback cannot exchange the code for a token, it answers `502` with a fixed failure name in `error`. A failure the engine can name in a word keeps that word in `detail`, for example `token_endpoint_401` or `token_response_too_large`. Any other failure, such as a token endpoint that cannot be reached or an answer that is not JSON, is answered `{ "error": "token_exchange_failed" }` with no `detail`. The error's own text can name internal hosts and ports, so it goes to the server log only. Nothing is stored.

### A consent belongs to the person who started it (`-132`)

The callback judges who presents a consent before using it up (DEC-1452 point 7). A consent started by a signed-in person and presented with no session is answered `401`; presented by another signed-in person it is answered `400`. In both cases it stays usable by the person who started it until it expires (ten minutes), so a callback that arrives in a browser tab that lost its session does not cost her the consent. A consent started from a credential request link belongs to the browser that pressed the link's button instead (`credential-requests.md`).

### Key Fingerprint: Making a Key Change Loud

The encryption key protects exactly two columns —
`system.connection_tokens.access_token` and `.refresh_token` — and those hold
live delegated OAuth credentials to users' third-party accounts.

A key change makes every one of them undecryptable, so it has to be loud: an
ephemeral filesystem that loses the per-install key (CLI-ZEROCONF-005..009) would
otherwise look like users who never connected.

**The envelope.** `encryptToken` emits `v2:<keyId>:<json>`, where `keyId` is the
first 16 hex of `sha256(derivedKey)`. `decryptToken` accepts both: `v1:` (try the
current key, and translate a GCM auth failure into the mismatch error) and `v2:`
(compare `keyId` first and fail immediately on mismatch). A new tagged
`EncryptionKeyMismatchError` is distinct from "no token row", and
`auth-headers.ts` reports it as such.

The token-encryption derivation is the same for both envelopes (`scryptSync(root,
'sovrium-token-salt', 32)`); only the `v2:` envelope names its key. That is what keeps every stored
ciphertext readable, and APP-CONNECTION-KEYID-002 is the guard on it. Its spec builds a `v1:`
envelope by hand rather than calling `encryptToken`, because `encryptToken` emits `v2:` only.

**The boot warning.** Rows carrying a foreign `keyId` are counted at startup and
reported as `⚠ N stored connection tokens were encrypted with a different key —
affected users must reconnect`. The server still comes up: refusing to boot would
take a whole deployment down over a subset of users needing to re-authorize.

### Implementation References

- **Schema**: `src/domain/models/app/connections/index.ts`
- **Auth callback**: `GET /api/connections/:name/callback`
- **Auth initiate**: `GET /api/connections/:name/authorize`
- **Envelope**: `src/infrastructure/crypto/token-encrypt.ts` (`v2:<keyId>:`; `EncryptionKeyMismatchError`)
- **Root secret**: `src/infrastructure/crypto/root-secret.ts`
- **Key-mismatch report**: `src/application/use-cases/automations/action-handlers/auth-headers.ts`
- **Foreign-keyId count**: `src/infrastructure/database/repositories/connections/connection-token-repository-live.ts`
- **Per-user tokens**: [US-AUTO-CONNECTIONS-007](per-user-tokens.md)
