# OAuth2 Client Credentials

> An OAuth2 connection that authenticates the app itself, with no user and no consent step: the engine fetches and reuses the token.

Use when the person asks: "the API gives us a client id and secret, no login", "machine-to-machine OAuth", "connect without anyone pressing Connect".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: ANALYTICS_CLIENT_ID }, { key: ANALYTICS_CLIENT_SECRET }]
connections:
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

`grantType: clientCredentials` needs `clientId`, `clientSecret` and `tokenUrl`, each accepting `$env.VAR`. The first call fetches a token and stores it encrypted, and calls reuse it until it expires.

## Constraints

- A refused token request fails the step, naming the connection. The API is never called without a token, and the console shows the error.
- Changing the client, secret, scopes, audience or `authenticationMethod` fetches a new token on the next call.
- `POST /api/admin/connections/<id>/authorize` answers `400` for this grant.

## Prove it live

`/_admin/connections` shows the connection `active` with no Connect button once a step has called it.
