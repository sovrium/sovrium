# Webhook Signatures

> Check a provider's signed webhook (Stripe, Slack, Svix, Shopify, Calendly, Paddle or your own layout) and answer Meta's subscription handshake.

Use when the person asks: "verify the Stripe signature", "accept Shopify webhooks", "Calendly says the signature is invalid", "connect Facebook Lead Ads".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: CALENDLY_WEBHOOK_SIGNING_KEY }, { key: META_VERIFY_TOKEN }, { key: META_APP_SECRET }]
automations:
  - name: calendly-booking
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
    actions:
      - { name: answer, type: webhook, operator: response, props: { status: 200 } }
  - name: meta-lead
    trigger:
      type: webhook
      method: POST
      verification: { style: meta, verifyToken: $env.META_VERIFY_TOKEN }
      auth:
        { type: hmac, secret: $env.META_APP_SECRET, header: X-Hub-Signature-256, prefix: 'sha256=' }
    actions:
      - { name: answer, type: webhook, operator: response, props: { status: 200 } }
```

## Constraints on `scheme`

- `hex` (the default): the raw body, signed hex in `header` (default `X-Signature`) after `prefix`.
- `base64`: the same, as base64 (Shopify's format).
- `stripe`: signs `<t>.<raw body>`, read from `Stripe-Signature: t=<t>,v1=<hex>`; any of several `v1` may match.
- `slack`: signs `v0:<timestamp>:<raw body>`, read from `X-Slack-Signature: v0=<hex>` and `X-Slack-Request-Timestamp`.
- `svix`: signs `<svix-id>.<svix-timestamp>.<raw body>`, read from `svix-signature: v1,<base64>`; the secret is the `whsec_…` value.
- `hmac-timestamp`: a hex HMAC-SHA256 under your `header`. `format: t=<ts>,v1=<sig>` (Calendly) or `t=<ts>,v0=<sig>` signs `<ts>.<raw body>`; `ts=<ts>;h1=<sig>` (Paddle Billing) signs `<ts>:<raw body>`. Another layout: `timestampKey`, `signatureKey`, `separator` (default `,`) and `join` (default `.`).
- A timestamped scheme refuses a request more than `tolerance` seconds (default 300) from the server clock, as a replay.

## Constraints refused at load

- `header`, `prefix` or `algorithm` beside `stripe`, `slack` or `svix`, which fix their own.
- `tolerance` beside `hex` or `base64`, which sign no timestamp.
- `hmac-timestamp` without `header`, or without exactly one layout (`format`, or `timestampKey` with `signatureKey`). `separator` and `join` need the keys.
- `format` or the layout keys beside another scheme; `prefix` or `algorithm` beside `hmac-timestamp`.

## Constraints on the handshake

- Meta (Facebook Pages, Lead Ads, Instagram, WhatsApp Cloud) checks an endpoint with a `GET` carrying `hub.verify_token` and `hub.challenge`. The right token gets `200` and the challenge, and creates no run; a wrong one gets `404`. Signed events then go through `auth` as usual.

## Prove it live

A delivery with a tampered body answers `401` and starts no run; the provider's own test delivery answers `200` and appears in the run history.
