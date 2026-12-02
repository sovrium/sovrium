# Webhook Authentication

> Checking who calls a webhook: a shared secret, a provider's signature, a signed-in session, and a provider's subscription handshake.

`auth` on a webhook trigger checks every request before the run starts. A request that fails the check answers `401` and runs nothing.

```yaml
# Requires env: [{ key: SHOP_WEBHOOK_TOKEN }] at the top of the app
trigger:
  type: webhook
  method: POST
  auth: { type: bearer, token: $env.SHOP_WEBHOOK_TOKEN }
```

`auth.type` is `bearer`, `apiKey`, `hmac`, `basic`, `session` or `projectKey`. The first four check a secret shared with one sender. Every credential value takes `$env.VAR`, and every comparison is constant-time.

:::details When a misconfigured `auth` passes validation

- `sovrium validate` does not check that a `bearer` block carries a `token`. An incomplete block fails at request time. Test an `auth` block by sending it a request.
- `projectKey` exists only beside a telemetry `protocol`; see **Telemetry Ingest**.

:::

## A shared key in a header

`apiKey` checks a header the sender sends back on every delivery, as Unipile does. Name it in `header` (`X-API-Key` by default) and the value in `key`.

```yaml
# Requires env: [{ key: UNIPILE_WEBHOOK_SECRET }] at the top of the app
trigger:
  type: webhook
  method: POST
  auth:
    type: apiKey
    header: Unipile-Auth
    key: $env.UNIPILE_WEBHOOK_SECRET # register the same value with the sender
```

## Signed-in callers

`session` admits a caller with a Sovrium session cookie or a user's API key in `x-api-key`. The run acts as that person, like a manual trigger, and reads her at `{{trigger.user.id}}`, `role`, `email` and `name`.

```yaml
trigger: { type: webhook, method: POST, auth: { type: session, requiredRole: member } }
```

:::details When a session call is refused

- A caller with neither credential, or without `requiredRole`, gets `404` and no run is created. An admin satisfies any role.
- On a server reachable from elsewhere, a cookie-carrying request another site sent is refused with `403`.
- `session` needs an `auth` block on the app.
- A caller with an API key, a trigger with `revealWriteOnly`, or `runAs: system` runs as the system instead. `runAs: system` needs a `requiredRole` other than the role every sign-up gets.

:::

## Provider signatures

An `hmac` webhook checks the signature the way its `scheme` says the provider writes it. Without `scheme`, it is `hex`.

| `scheme`         | Signed string                           | Where the signature is read                                                       |
| ---------------- | --------------------------------------- | --------------------------------------------------------------------------------- |
| `hex`            | the raw body                            | `header` (default `X-Signature`), after `prefix`, as hex                          |
| `base64`         | the raw body                            | `header`, after `prefix`, as base64 (Shopify's format)                            |
| `stripe`         | `<t>.<raw body>`                        | `Stripe-Signature: t=<t>,v1=<hex>`; any of several `v1` entries may match         |
| `slack`          | `v0:<timestamp>:<raw body>`             | `X-Slack-Signature: v0=<hex>`, with the timestamp in `X-Slack-Request-Timestamp`  |
| `svix`           | `<svix-id>.<svix-timestamp>.<raw body>` | `svix-signature: v1,<base64>`, any of several; the secret is the `whsec_…` value  |
| `hmac-timestamp` | set by the layout                       | the `header` you name, laid out as `format` says or as its keys spell out, as hex |

`stripe`, `slack` and `svix` sign a timestamp: a request more than `tolerance` seconds (300 by default) from the server clock is refused as a replay.

### Timestamped signatures under your own header

`hmac-timestamp` reads a hex HMAC-SHA256 under the header you name, in the layout `format` picks:

| `format`           | Signed string     | Example sender                                                                   |
| ------------------ | ----------------- | -------------------------------------------------------------------------------- |
| `t=<ts>,v1=<sig>`  | `<ts>.<raw body>` | Calendly, in `Calendly-Webhook-Signature`; any of several `v1` entries may match |
| `ts=<ts>;h1=<sig>` | `<ts>:<raw body>` | Paddle Billing, in `Paddle-Signature`                                            |
| `t=<ts>,v0=<sig>`  | `<ts>.<raw body>` | the same layout as Stripe's, with the signature under a `v0` tag                 |

```yaml
# Requires env: [{ key: CALENDLY_WEBHOOK_SIGNING_KEY }] at the top of the app
trigger:
  type: webhook
  method: POST
  auth:
    type: hmac
    scheme: hmac-timestamp
    header: Calendly-Webhook-Signature
    format: t=<ts>,v1=<sig>
    secret: $env.CALENDLY_WEBHOOK_SIGNING_KEY
    tolerance: 180
```

For a layout no `format` names, spell it out with the entry names and separators:

```yaml
# Requires env: [{ key: RELAY_WEBHOOK_SECRET }] at the top of the app
trigger:
  type: webhook
  method: POST
  auth:
    type: hmac
    scheme: hmac-timestamp
    header: X-Relay-Signature
    timestampKey: ts
    signatureKey: sig1
    separator: ';' # between entries, ',' by default
    join: ':' # between timestamp and body, '.' by default
    secret: $env.RELAY_WEBHOOK_SECRET
```

:::details When a signature setup is refused at load

- `header`, `prefix` or `algorithm` beside `stripe`, `slack` or `svix`, which fix their own.
- `tolerance` beside `hex` or `base64`, which sign no timestamp.
- `hmac-timestamp` without `header`, or without exactly one layout: `format`, or `timestampKey` with `signatureKey`. `separator` and `join` need the keys.
- `format` or the layout keys beside another scheme, and `prefix` or `algorithm` beside `hmac-timestamp`.

:::

## A provider's subscription handshake

Meta (Facebook Pages, Lead Ads, Instagram, WhatsApp Cloud) checks an endpoint with a `GET` carrying `hub.verify_token` and `hub.challenge` before it delivers anything. `verification` answers it:

```yaml
# Requires env: [{ key: META_VERIFY_TOKEN }, { key: META_APP_SECRET }] at the top of the app
trigger:
  type: webhook
  method: POST
  verification: { style: meta, verifyToken: $env.META_VERIFY_TOKEN }
  auth: { type: hmac, secret: $env.META_APP_SECRET, header: X-Hub-Signature-256, prefix: 'sha256=' }
```

A handshake with the right token gets `200` and the challenge, and creates no run. A wrong token gets `404`. The signed events that follow go through `auth` as usual.

`GET /api/automations` lists every secret of a webhook's `auth` and `verification` as `[redacted]`.
