# Webhook & Cron Triggers

> Start an automation when another system calls the app's webhook address: methods, deduplication, rate limits, and what the run reads of the request.

Use when the person asks: "when Stripe sends a payment, record it", "let our shop call the app when an order is placed", "receive a webhook from GitHub", "Zapier should create a contact here".

## Operation

No operation ships for this yet: edit the config below. On a schedule instead: **Scheduled Automations**.

## Config

```yaml
env: [{ key: STRIPE_SIGNING_SECRET }]
tables:
  - name: payments
    fields: [{ id: 1, name: reference, type: single-line-text }]
automations:
  - name: stripe-payment
    trigger:
      type: webhook # served at /api/automations/stripe-payment/webhook
      method: [POST]
      auth: { type: hmac, scheme: stripe, secret: $env.STRIPE_SIGNING_SECRET }
      deduplicationKey: '{{trigger.data.body.id}}' # drop a redelivery of the same event
      deduplicationWindow: 600 # seconds, 300 by default
    actions:
      - name: keep
        type: record
        operator: create
        props: { table: payments, data: { reference: '{{trigger.data.body.data.object.id}}' } }
```

<!-- sovrium:options WebhookTriggerSchema -->

## Constraints

- The address is `/api/automations/{name}/webhook`. Checking the caller (`auth`, provider signatures, handshakes): **Webhook Authentication**. Shaping the answer: **Webhook Answers**. A `protocol` receives telemetry instead: **Telemetry Ingest**.
- No `auth` and no `rateLimit`: 120 calls per minute from one address; the 121st answers `429` with `Retry-After`. A declared `rateLimit` (`window` is an alias of `windowSeconds`) replaces that budget.
- A call that would leave more than 100 runs waiting for a concurrency slot answers `503` with `Retry-After` and starts nothing.
- When the server is full, a call the app declares keeps its place as a write: a webhook of a switched-on automation with a method it accepts, or a message the mail relay hands over with its token. A page load is asked to come back; an unknown name or wrong relay token waits like a page load. `auth` is checked when its turn comes: a wrong secret keeps its place, then answers `401`.
- A public webhook whose steps send to an address read from `trigger.data` (email recipients, an invite, SMS numbers, an `http` URL's host) prints a warning at start and in `sovrium validate`: anyone could make the app send there. Write the destination in the step, or authenticate the webhook.

## Constraints on what the run reads

- `{{trigger.data.body.*}}`, `{{trigger.data.headers.*}}`, `{{trigger.data.query.*}}`, with `method`, `path` and `ip` beside them. A scalar body field is also at `{{trigger.data.<field>}}`.
- A JSON or untyped body arrives parsed, a form-encoded body as its fields, a multipart body as its text parts. A file part arrives as its `name`, `type` and `size`, never its content.
- A credential header (the one `auth` reads, or a name holding `authorization`, `cookie`, `token`, `secret`, `signature`, `api-key` or `password`) reads `***`.
- The body is recorded as received, for whoever may read the run: send a credential your steps need from `$env`, never in the body.
- `{{trigger.user.*}}` names the caller of an API key or a `session` webhook. A posted `user` field lands under `{{trigger.data.*}}`, never there.

## Prove it live

`curl -X POST https://<app>/api/automations/stripe-payment/webhook` without a signature answers `401`. A signed delivery answers `200` with `{ "id", "status": "completed" }`, and `payments` holds one record; the same event sent again starts no second run.
