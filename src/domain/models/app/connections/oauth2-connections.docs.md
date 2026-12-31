# OAuth2 Connections

> Connect a service through its OAuth2 consent flow once: the token is stored encrypted and refreshed, shared by the app or kept per person.

Use when the person asks: "connect our Google account", "each user should act as themselves in HubSpot", "which redirect URL do I give the provider?".

## Operation

No operation ships for this yet: edit the config, then press **Connect** in `/_admin/connections`.

## Config

```yaml
env: [{ key: HUBSPOT_CLIENT_ID }, { key: HUBSPOT_CLIENT_SECRET }]
connections:
  - name: hubspot
    type: oauth2
    props:
      provider: hubspot # fills authorizationUrl and tokenUrl
      clientId: $env.HUBSPOT_CLIENT_ID
      clientSecret: $env.HUBSPOT_CLIENT_SECRET
      scopes: [crm.objects.contacts.read]
      scope: user # app: one shared token; user: a token per person
      extraAuthParams: { access_type: offline, prompt: consent }
```

## Constraints on providers and redirects

- `provider` fills in the authorization and token URLs for `airtable`, `github`, `google`, `hubspot`, `linkedin`, `microsoft`, `notion`, `salesforce` or `slack`. An explicit URL (`authorizationUrl`, `tokenUrl`) wins over the preset. Any other provider needs both URLs, or the config is refused at load.
- By default the callback is `<base URL>/api/connections/<name>/callback` when the app starts the flow, and `<base URL>/api/admin/connections/<name>/callback` from the console's Connect button. The base URL is `BASE_URL`, or the address the request arrived on.
- Register the callback of every place you connect from. Set `redirectUri` only to use another address; it then replaces the default everywhere.
- Every authorization uses PKCE with S256. Set `pkce: none` only for a provider that refuses a code challenge, `pkce: plain` only for one that cannot compute S256.
- The console's Connect sends its page as `returnTo`, and the callback lands back there. A `returnTo` that is not a path on this instance is ignored, and the callback lands on `/_admin/connections`.

## Constraints on app and user scope

- `scope: app` stores one shared token. `scope: user` stores a token per person, so each person's actions act as themselves.
- An app-scoped token is used by every automation naming the connection, including cron and webhook runs that have no user. App scope limits who connects it, not who uses it.
- Only an admin who may edit operations connects, replaces or disconnects an app-scoped connection, with a passkey session when the app requires one for admins. Any admin reads its status. Anyone else gets `404`.
- Her right is checked again when the provider sends her back. If she lost it meanwhile, she gets `404` and nothing is stored.
- A manual trigger whose connection actions are all user-scoped needs the member role instead of admin. Any app-scoped reference keeps it at admin.

## Prove it live

After **Connect**, `GET /api/connections/hubspot/status` answers `active`.

<!-- sovrium:options OAuth2ConnectionSchema -->
