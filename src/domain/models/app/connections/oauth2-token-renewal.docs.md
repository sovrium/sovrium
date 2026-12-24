# OAuth2 Tokens That Cannot Renew

> Providers such as LinkedIn and Meta issue no refresh token, so their tokens lapse: how Sovrium warns before, exchanges Meta's for a long-lived one, and what each status means.

Use when the person asks: "LinkedIn disconnects every two months", "why does the connection say reconnect needed?", "keep our Facebook page token alive".

## Operation

No operation ships for this yet: edit the config below, then **Reconnect** in `/_admin/connections`.

## Config

```yaml
env: [{ key: META_APP_ID }, { key: META_APP_SECRET }]
connections:
  - name: meta-pages
    type: oauth2
    props:
      clientId: $env.META_APP_ID
      clientSecret: $env.META_APP_SECRET
      authorizationUrl: 'https://www.facebook.com/v19.0/dialog/oauth'
      tokenUrl: 'https://graph.facebook.com/v19.0/oauth/access_token'
      longLivedToken: { style: meta, renewWithinDays: 30 }
```

## Constraints

- LinkedIn and Meta issue no refresh token. From 7 days before expiry, `GET /api/connections/<name>/status` answers `reconnect-needed`, and `/_admin/connections` offers **Reconnect**. Once lapsed, a step fails, naming the connection, and the API is not called.
- For Meta, `longLivedToken: { style: meta }` makes the callback exchange the short token for one valid about 60 days; if Meta refuses, nothing is stored.
- A call within `renewWithinDays` (30 by default) of expiry exchanges it again; a refused renewal is logged and the stored token used. Unused for 60 days, it lapses.
- A token with a refresh token renews itself and shows `active` in the console. Its status route still answers `expired` once the access token lapses, which only means the next call refreshes it.
- A connection nobody has authorized shows `not-connected` with **Connect**, and counts as waiting on an operator.

## Prove it live

`GET /api/connections/meta-pages/status` answers `active` after **Connect**, and `reconnect-needed` in the last 7 days before the token lapses.
