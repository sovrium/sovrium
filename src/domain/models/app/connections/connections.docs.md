# Connections

> Credentials for an external service, stored once and referenced by name: OAuth2 with automatic refresh, API key, basic auth, bearer token, or a credential exchanged for a short-lived token.

A connection stores the credentials for one external service. HTTP and AI actions name it, and Sovrium attaches the right authentication to each request.

```yaml
env:
  - { key: GOOGLE_CLIENT_ID, description: Google OAuth client id }
  - { key: GOOGLE_CLIENT_SECRET, description: Google OAuth client secret }

connections:
  - name: crm-oauth
    label: Acme CRM
    type: oauth2
    props:
      provider: google
      clientId: $env.GOOGLE_CLIENT_ID
      clientSecret: $env.GOOGLE_CLIENT_SECRET
      scopes: [openid, email, profile]
```

Each connection has a kebab-case `name`, unique in the app, a `type` that decides the shape of `props`, and an optional `label` and `description`. Put secrets in `$env.VAR`, never inline.

## Using one

Name the connection on a step. The step calls a host the connection declares in `baseUrl`.

```yaml
- name: fetch
  type: http
  operator: get
  props: { url: 'https://api.github.com/user', connection: github-api }
```

:::details When a step with a connection is refused or sends nothing

- The step must call a host written in the config (literally, or read whole from `$env.VAR`), with templates only in the path or query, and the connection must declare `baseUrl`. `sovrium validate` and `sovrium start` refuse it otherwise, naming the step.
- At run time the credential goes only to the origin of `baseUrl` or one listed in `allowedOrigins`. Any other origin fails the step and nothing is sent. List the other hosts of an API spread over several, such as `https://sheets.googleapis.com` beside `https://www.googleapis.com`.
- A redirect to another origin is followed without the credential. A token request is never re-sent to another origin: the step fails, saying it was redirected.

:::

## OAuth2

OAuth2 connections have their own page, **OAuth2 Connections**: the authorization-code flow, app or user scope, client credentials, links for someone outside the team, and tokens that cannot renew.

## API key

```yaml
# Requires env: [{ key: GITHUB_TOKEN }] at the top of the app
- name: github-api
  type: apiKey
  props: { key: $env.GITHUB_TOKEN, header: Authorization, prefix: Bearer }
  baseUrl: https://api.github.com # the only origin that receives the key
```

`header` defaults to `X-API-Key`. `prefix` goes before the value, as for an `Authorization` header. For a service that reads the key from the address, set `query` to the parameter name (`query: api_key`); `header` and `prefix` are then ignored.

<!-- sovrium:options ApiKeyConnectionSchema -->

:::details When a query-string key is not sent

- `connection/call` and the `http` actions send it. A `webhook/send` naming such a connection fails rather than deliver without the key.

:::

## Basic auth

```yaml
# Requires env: [{ key: LEGACY_USER }, { key: LEGACY_PASS }] at the top of the app
- name: legacy-api
  type: basic
  props: { username: $env.LEGACY_USER, password: $env.LEGACY_PASS }
```

For an API that takes its key as the password with no username, write `username: ''`; the pair is sent as `:<password>`. If both are empty, the step fails without calling the API.

`provider: twilio` lets the engine send its own text messages, such as signing codes (`verify.sms.connection`): the username is the account id, the password the auth token. Those codes never appear in a run.

<!-- sovrium:options BasicConnectionSchema -->

## Bearer token

A static token sent in the `Authorization` header. It is never refreshed; use OAuth2 for short-lived tokens.

```yaml
# Requires env: [{ key: INTERNAL_SERVICE_TOKEN }] at the top of the app
- name: internal-svc
  type: bearer
  props: { token: $env.INTERNAL_SERVICE_TOKEN }
```

<!-- sovrium:options BearerConnectionSchema -->

## Token exchange

For an API that trades a key for a short-lived token without being an OAuth2 server, such as Spendesk.

```yaml
# Requires env: [{ key: SPENDESK_CLIENT_ID }, { key: SPENDESK_CLIENT_SECRET }] at the top of the app
- name: spendesk
  type: tokenExchange
  props:
    tokenUrl: https://public-api.spendesk.com/v1/auth/token
    body: { client_id: $env.SPENDESK_CLIENT_ID, client_secret: $env.SPENDESK_CLIENT_SECRET }
```

The first call posts `body` to `tokenUrl` and reads `access_token` and `expires_in` from the answer (`tokenPath`, `expiresInPath`). The token is stored encrypted and sent as `Authorization: Bearer <token>` (`header`, `prefix`) until it expires.

<!-- sovrium:options TokenExchangeConnectionSchema -->

:::details When a token exchange fails or asks again

- A refused token request fails the step, naming the connection. The API is never called without a token.
- An answer with no lifetime is kept for an hour. Changing the endpoint, credential or paths fetches a new token.
- `tokenUrl` and its redirects pass the outbound-address guard of the HTTP actions, as do OAuth2 token and refresh requests. None is re-sent to another origin by a 307 or 308 redirect.

:::

## File servers and SSH hosts

An `sftp` or `ftp` connection holds a file server for the `transfer` steps (see **Transfer Actions**). An `ssh` connection holds one of your servers for the `ssh/command` step (see **SSH Command Action**), with the same props except `baseDirectory`.

```yaml
connections:
  - name: carrier-sftp
    type: sftp
    props:
      host: sftp.carrier.example
      username: acme-orders
      privateKey: $env.CARRIER_SFTP_KEY
      hostKeyFingerprint: SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk
      baseDirectory: /inbox
```

:::details When a file server or SSH connection is refused

- `password`, `privateKey` and `passphrase` must be `$env.NAME`. Anything else is refused at validation.
- `sftp` and `ssh` need `hostKeyFingerprint`. Read it with `ssh-keyscan -t ed25519 <host> | ssh-keygen -lf -`. Sovrium never trusts an unnamed key and never generates one.
- `ftp` always uses explicit TLS, checked against the system's authorities or the `ca` named. `tls: off` works only for `localhost`, `127.0.0.1` or `::1`.
- The SSH account is the only fence on the host. Give it only what the declared commands need.

:::

## A connection whose credential is not set

A connection whose credential reads an unset `$env.VAR` can be declared before it is switched on. Each run that needs it is recorded **skipped**, naming the connection and the variable: `Connection "Team chat" is not configured: CHAT_TOKEN is not set`. Nothing is sent, retried or alerted.

This covers API key, basic, bearer, client-credentials and token-exchange connections. A credential that is set but refused by the service is a normal failure, retried and alerted.

## Operations and inbound keys

A connection can declare its service's endpoints and call them by name: see **Connection Operations**. A connection holds someone else's credential to call their API. The keys your instance issues for others to call yours are a separate feature.
