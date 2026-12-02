# OAuth2 Connections

> OAuth2 connections: the authorization-code flow, shared or per-user tokens, client credentials, consent links for outsiders, and tokens that cannot renew.

An OAuth2 connection runs the authorization-code flow once, stores the token encrypted, and refreshes it as it expires. Credentials stay in `$env`.

```yaml
# Requires env: [{ key: HUBSPOT_CLIENT_ID }, { key: HUBSPOT_CLIENT_SECRET }] at the top of the app
- name: hubspot
  type: oauth2
  props:
    clientId: $env.HUBSPOT_CLIENT_ID
    clientSecret: $env.HUBSPOT_CLIENT_SECRET
    authorizationUrl: 'https://app.hubspot.com/oauth/authorize'
    tokenUrl: 'https://api.hubapi.com/oauth/v1/token'
    scopes: [crm.objects.contacts.read]
    redirectUri: 'https://myapp.example.com/oauth/callback'
    scope: user
    extraAuthParams: { access_type: offline, prompt: consent }
```

`provider` fills in the authorization and token URLs for `airtable`, `github`, `google`, `hubspot`, `linkedin`, `microsoft`, `notion`, `salesforce` or `slack`. An explicit URL wins over the preset. Any other provider needs both URLs, or the config is refused at load.

<!-- sovrium:options OAuth2ConnectionSchema -->

:::details Which redirect address to register

- By default the callback is `<base URL>/api/connections/<name>/callback` when the app starts the flow, and `<base URL>/api/admin/connections/<name>/callback` from the console's Connect button. The base URL is `BASE_URL`, or the address the request arrived on.
- Register the callback of every place you connect from. Set `redirectUri` only to use another address; it then replaces the default everywhere.
- Every authorization uses PKCE with S256. Set `pkce: none` only for a provider that refuses a code challenge, `pkce: plain` only for one that cannot compute S256.
- The console's Connect sends its page as `returnTo`, and the callback lands back there. A `returnTo` that is not a path on this instance is ignored, and the callback lands on `/_admin/connections`.

:::

## App scope or user scope

`scope: app` stores one shared token. `scope: user` stores a token per person, so each person's actions act as themselves.

**An app-scoped token is used by every automation naming the connection**, including cron and webhook runs that have no user. App scope limits who connects it, not who uses it.

:::details Who may connect an app-scoped connection

- Only an admin who may edit operations connects, replaces or disconnects it, with a passkey session when the app requires one for admins. Any admin reads its status. Anyone else gets `404`.
- Her right is checked again when the provider sends her back. If she lost it meanwhile, she gets `404` and nothing is stored.
- A manual trigger whose connection actions are all user-scoped needs the member role instead of admin. Any app-scoped reference keeps it at admin.

:::

## Client credentials

`grantType: clientCredentials` authenticates the client itself, with no user and no consent step. It needs `clientId`, `clientSecret` and `tokenUrl`, each accepting `$env.VAR`.

```yaml
# Requires env: [{ key: ANALYTICS_CLIENT_ID }, { key: ANALYTICS_CLIENT_SECRET }] at the top of the app
- name: analytics-export
  type: oauth2
  props:
    grantType: clientCredentials
    clientId: $env.ANALYTICS_CLIENT_ID
    clientSecret: $env.ANALYTICS_CLIENT_SECRET
    tokenUrl: 'https://api.example.com/oauth/token'
    scopes: [data-export]
    audience: 'https://api.example.com'
```

The first call fetches a token and stores it encrypted, and calls reuse it until it expires. The console shows the connection `active` with no Connect button.

:::details When a client-credentials token is refused

- A refused token request fails the step, naming the connection. The API is never called without a token, and the console shows the error.
- Changing the client, secret, scopes, audience or `authenticationMethod` fetches a new token on the next call.
- `POST /api/admin/connections/<id>/authorize` answers `400` for this grant.

:::

## Letting someone outside the team authorise it

An admin who may edit operations can create a one-time link for an app-scoped OAuth2 connection. The person who follows it needs no account: she consents at the provider, and her token replaces the connection's.

```bash
curl -X POST --cookie "$SOVRIUM_SESSION" https://your-app.example.com/api/connections/crm-oauth/credential-requests \
  --header 'Content-Type: application/json' --data '{ "expiresIn": "48h" }'
```

:::details How a credential-request link behaves

- The answer is `201` with `{ id, connection, url, expiresAt, replacesConnected }`. The link is shown once; only a hash of its secret is stored.
- `expiresIn` runs from 1 hour to 7 days, 72 hours by default. Outside that range: `400`.
- Opening the link uses nothing. It is used up when a consent completes, in the browser that pressed the page's button, so a link a mail scanner previewed still works.
- The visitor gets no session and sees only a page naming the app and the connection, then a confirmation. Pages follow her browser's language, French or English.
- A connection has one live link. A new one revokes the old, and a link stops working when its admin loses the right to edit operations.
- A used, expired, revoked or unknown link, or a link carried to another connection, shows the same `404` page. So do user-scoped connections, other connection types and other callers.
- The audit trail records a link asked for, completed (with the provider account, when named), expired and revoked, never the link. Opening links is rate-limited per address.

:::

## Tokens that cannot renew

Some providers issue no refresh token, so their tokens lapse. Sovrium warns before they do.

:::details When a token cannot be renewed

- LinkedIn and Meta issue no refresh token. From 7 days before expiry, `GET /api/connections/<name>/status` answers `reconnect-needed`, and `/_admin/connections` offers **Reconnect**. Once lapsed, a step fails, naming the connection, and the API is not called.
- For Meta, declare `longLivedToken: { style: meta }`. The callback exchanges the short token for one valid about 60 days; if Meta refuses, nothing is stored. A call within `renewWithinDays` (30 by default) of expiry exchanges it again; a refused renewal is logged and the stored token used. Unused for 60 days, it lapses.
- A token with a refresh token renews itself and shows `active` in the console. Its status route still answers `expired` once the access token lapses, which only means the next call refreshes it.
- A connection nobody has authorized shows `not-connected` with **Connect**, and counts as waiting on an operator.

:::

## Related reading

- **Connections**: the other connection types and how a step uses one.
- **Connection Operations**: `$token.FIELD` as a per-customer `baseUrl`.
