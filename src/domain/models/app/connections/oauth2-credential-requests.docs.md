# OAuth2 Credential Request Links

> A one-time link that lets someone outside the team, with no account, consent at the provider so their token becomes an app-scoped OAuth2 connection's.

Use when the person asks: "my client must connect their own Google account", "send a link so the accountant authorises our access", "someone without an account needs to connect the CRM".

## Operation

No operation ships for this yet: create the link with the API below.

## Config

```yaml
env: [{ key: CRM_CLIENT_ID }, { key: CRM_CLIENT_SECRET }]
connections:
  - name: crm-oauth
    type: oauth2
    props:
      {
        provider: google,
        clientId: $env.CRM_CLIENT_ID,
        clientSecret: $env.CRM_CLIENT_SECRET,
        scope: app,
      }
```

```bash
curl -X POST --cookie "$SOVRIUM_SESSION" https://your-app.example.com/api/connections/crm-oauth/credential-requests \
  --header 'Content-Type: application/json' --data '{ "expiresIn": "48h" }'
```

## Constraints on creating a link

- Only an admin who may edit operations creates one, for an app-scoped OAuth2 connection.
- The answer is `201` with `{ id, connection, url, expiresAt, replacesConnected }`. The link is shown once; only a hash of its secret is stored.
- `expiresIn` runs from 1 hour to 7 days, 72 hours by default. Outside that range: `400`.
- The body takes `expiresIn` alone. Another name answers `400` naming it; the earlier link still works.
- A connection has one live link. A new one revokes the old, and a link stops working when its admin loses the right to edit operations.

## Constraints on following a link

- Opening the link uses nothing. It is used up when a consent completes, in the browser that pressed the page's button, so a link a mail scanner previewed still works.
- The visitor gets no session and sees only a page naming the app and the connection, then a confirmation. Pages follow her browser's language, French or English.
- A used, expired, revoked or unknown link, or a link carried to another connection, shows the same `404` page. So do user-scoped connections, other connection types and other callers.
- The audit trail records a link asked for, completed (with the provider account, when named), expired and revoked, never the link. Opening links is rate-limited per address.

## Prove it live

Open the `url` the call answered, consent at the provider: `GET /api/connections/crm-oauth/status` answers `active`.
