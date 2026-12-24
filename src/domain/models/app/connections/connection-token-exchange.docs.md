# Token Exchange Connections

> An API that trades a key for a short-lived token without being an OAuth2 server, such as Spendesk: the engine fetches the token, keeps it and renews it.

Use when the person asks: "the API gives me a token for my client id and secret", "connect Spendesk", "the token expires every hour".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: SPENDESK_CLIENT_ID }, { key: SPENDESK_CLIENT_SECRET }]
connections:
  - name: spendesk
    type: tokenExchange
    props:
      tokenUrl: https://public-api.spendesk.com/v1/auth/token
      body: { client_id: $env.SPENDESK_CLIENT_ID, client_secret: $env.SPENDESK_CLIENT_SECRET }
    baseUrl: https://public-api.spendesk.com
```

The first call posts `body` to `tokenUrl` and reads `access_token` and `expires_in` from the answer (`tokenPath`, `expiresInPath`). The token is stored encrypted and sent as `Authorization: Bearer <token>` (`header`, `prefix`) until it expires.

## Constraints

- A refused token request fails the step, naming the connection. The API is never called without a token.
- An answer with no lifetime is kept for an hour. Changing the endpoint, credential or paths fetches a new token.
- `tokenUrl` and its redirects pass the outbound-address guard of the HTTP actions, as do OAuth2 token and refresh requests. None is re-sent to another origin by a 307 or 308 redirect.

## Prove it live

A step naming `spendesk` succeeds on its first call; a second call within the token's lifetime posts nothing to `tokenUrl`.

<!-- sovrium:options TokenExchangeConnectionSchema -->
