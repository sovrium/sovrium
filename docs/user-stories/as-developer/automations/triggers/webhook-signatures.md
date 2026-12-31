# Webhook Signature Schemes

> **Feature Area**: Automations - Triggers
> **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` (`auth.scheme`, `auth.tolerance`)
> **E2E Specs**: `specs/automations/triggers/webhook-signatures.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158; DEC-321 (the spelled-out `hmac-timestamp` layout)

## US-AUTOMATIONS-TRIGGERS-WEBHOOK-SIGNATURES: Verify a Provider's Signature by Naming Its Scheme

**As a** developer receiving webhooks from Stripe, Slack, Shopify or a Svix-based sender (Clerk, Resend),
**I want to** name the provider's signature scheme on my webhook's `hmac` auth,
**so that** Sovrium checks the signature exactly as the provider writes it, refuses replays, and I never re-implement a signing format by hand.

### Overview

Providers write their signatures differently. GitHub and Meta send a hex digest of the raw body in
one header, after an optional prefix; Shopify writes the digest in base64; Stripe, Slack and Svix
sign a string that includes a timestamp, so an old request cannot be replayed.

`scheme` names how the signature is written. Omitted, it is `hex`.

| `scheme` | Signed string                           | Where the signature is read                                                      | Secret                                  |
| -------- | --------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------- |
| `hex`    | the raw body                            | `header`, after `prefix`, as hex                                                 | used as given                           |
| `base64` | the raw body                            | `header`, after `prefix`, as base64                                              | used as given                           |
| `stripe` | `<t>.<raw body>`                        | `Stripe-Signature: t=<t>,v1=<hex>` — any of several `v1` entries may match       | used as given (`whsec_…` included)      |
| `slack`  | `v0:<timestamp>:<raw body>`             | `X-Slack-Signature: v0=<hex>`, timestamp from `X-Slack-Request-Timestamp`        | used as given                           |
| `svix`   | `<svix-id>.<svix-timestamp>.<raw body>` | `svix-signature: v1,<base64>` — any of several space-separated entries may match | the part after `whsec_`, base64-decoded |

The three named schemes are always HMAC-SHA256 and fix their own headers, so `header`, `prefix` and `algorithm` beside them are refused when the config loads rather than silently ignored. They also carry a timestamp: a request whose signed timestamp differs from the server clock by more than `tolerance` seconds (300 by default, the providers' own recommendation) is refused as a replay, however valid its signature. `tolerance` means nothing to `hex` and `base64`, which sign no timestamp, and is refused beside them.

```yaml
automations:
  - name: stripe-payments
    trigger:
      type: webhook
      method: POST
      auth: { type: hmac, scheme: stripe, secret: $env.STRIPE_WEBHOOK_SECRET }
    actions:
      - name: savePayment
        type: record
        operator: create
        props:
          table: payments
          data: { stripeId: '{{trigger.data.body.data.object.id}}' }

  - name: shopify-orders
    trigger:
      type: webhook
      method: POST
      auth:
        type: hmac
        scheme: base64
        secret: $env.SHOPIFY_WEBHOOK_SECRET
        header: X-Shopify-Hmac-Sha256
```

Every refusal is the same `401` an `hmac` webhook answers to a wrong signature, and none of them runs the automation. Comparisons stay constant-time.

#### A layout no preset names

`hmac-timestamp` reads a timestamp and a signature carried together in the header the operator names. `format` names a documented layout: `t=<ts>,v1=<sig>` (Stripe's, used by Calendly), `ts=<ts>;h1=<sig>` (Paddle Billing) and `t=<ts>,v0=<sig>` (the Stripe string under a `v0` tag, over `<ts>.<raw body>`). A sender none of them names is declared by spelling the layout out: `timestampKey` and `signatureKey` name the two entries, `separator` the character between entries (`,` by default, or `;`), and `join` the character between the timestamp and the raw body in the signed string (`.` by default, or `:`).

```yaml
automations:
  - name: inbox-messages
    trigger:
      type: webhook
      method: POST
      auth:
        type: hmac
        scheme: hmac-timestamp
        header: inbox-signature
        timestampKey: t
        signatureKey: v0
        secret: $env.INBOX_WEBHOOK_SECRET
```

A layout is given once: `format` beside the spelled-out keys, one key without the other, or any of the four beside another scheme is refused when the config loads, naming the automation and the property.

### Acceptance Criteria

| Spec ID                                                | Criterion                                                                                                                                       | Status |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-001          | A base64 digest of the raw body in the declared header runs the automation, and a hex digest there is refused                                   | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-002          | A Stripe-signed event runs the automation, including when one of several `v1` signatures matches                                                | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-003          | Answers 401 to a Stripe signature older than the tolerance, running nothing                                                                     | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-004          | Answers 401 to a Stripe signature computed over another body, running nothing                                                                   | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-005          | A Slack-signed request runs the automation, and the same request past the tolerance is refused                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-006          | A Svix-signed request runs with a `whsec_` secret, and a replay under another message id is refused                                             | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-007          | Refuses to start an app declaring a header, prefix or algorithm beside a named scheme                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-REGRESSION   | Webhooks from Stripe, Slack, Shopify and Svix senders are verified by naming their scheme                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-008          | Runs for a Calendly delivery signed with hmac-timestamp in the header it names, including when one of several v1 signatures matches             | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-009          | Answers 401 to an hmac-timestamp signature made with another secret, running nothing                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-010          | Answers 401 to an hmac-timestamp signature older than its tolerance, running nothing                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-011          | Reads the hmac-timestamp signature only from the header it names, in the format it names                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-012          | Refuses to start an app declaring hmac-timestamp without a header or a format, or a format beside another scheme                                | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-REGRESSION-2 | Webhooks from Calendly and Paddle are verified by naming their header and format                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-013          | A delivery signed `t=<ts>,v0=<sig>` runs under the format preset, and the same digest under a `v1` tag is refused                               | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-014          | A delivery verified by a layout spelled out with `timestampKey` and `signatureKey` runs, and is refused past the tolerance or with another body | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-015          | A spelled-out layout is read with the separator and the join it names                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-016          | Refuses to start an app declaring a format beside spelled-out keys, one key without the other, or a key beside another scheme                   | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-SIGNATURES-REGRESSION-3 | Webhooks from an inbox relay and a custom relay are verified by a preset or a spelled-out layout                                                | ✅     |

### E2E Spec File

- `specs/automations/triggers/webhook-signatures.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` — `auth.scheme` (`hex` by default) and `auth.tolerance` (300 seconds by default); for `hmac-timestamp`, `auth.format` or the spelled-out `auth.timestampKey`, `auth.signatureKey`, `auth.separator` and `auth.join`.
- **Runtime**: the `hmac` check of the webhook route verifies each scheme over the raw body, constant-time, before anything runs.
- **Load-time check**: a named scheme beside `header`, `prefix` or `algorithm`, or `tolerance` beside `hex` / `base64`, refuses the config naming the automation.
