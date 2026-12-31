# Webhook Verification Handshake

> **Feature Area**: Automations - Triggers
> **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` (`verification`)
> **E2E Specs**: `specs/automations/triggers/webhook-verification.spec.ts`
> **Decision**: `docs/user-stories/decisions.md` DEC-158

## US-AUTOMATIONS-TRIGGERS-WEBHOOK-VERIFICATION: Answer a Provider's Subscription Handshake

**As a** developer receiving events from Meta (Facebook Lead Ads, Pages, Instagram, WhatsApp Cloud),
**I want to** declare the verify token on my webhook trigger and have Sovrium answer the provider's subscription handshake,
**so that** the provider accepts my webhook and starts delivering leads and incoming messages to my automation.

### Overview

Before Meta delivers a single event it verifies the endpoint: it sends a `GET` carrying `hub.mode=subscribe`, `hub.verify_token` (the token the developer typed in Meta's console) and `hub.challenge`, and it subscribes the endpoint only if the answer is `200` with the challenge as the body. A webhook that cannot answer that request can never receive events, whatever it does with them.

```yaml
automations:
  - name: facebook-leads
    trigger:
      type: webhook
      method: POST
      verification: { style: meta, verifyToken: $env.META_VERIFY_TOKEN }
      auth:
        { type: hmac, secret: $env.META_APP_SECRET, header: X-Hub-Signature-256, prefix: 'sha256=' }
    actions:
      - name: saveLead
        type: record
        operator: create
        props: { table: leads, data: { payload: '{{json trigger.data.body.entry}}' } }
```

| Request                                                                         | Answer                                                                                 |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `GET` with `hub.mode=subscribe`, the right `hub.verify_token`, a challenge      | `200`, `text/plain`, the challenge verbatim. No run is created.                        |
| `GET` with a wrong or missing verify token, another `hub.mode`, or no challenge | `404`, no challenge, no run — the same answer as an endpoint that does not exist.      |
| `POST` event                                                                    | Unchanged: the trigger's own `auth` (Meta signs with `X-Hub-Signature-256`) and a run. |

The event's payload is read the way any webhook payload is: `trigger.data.body` holds the posted JSON, and `{{json …}}` writes an object or an array into a text field as JSON rather than as `[object Object]`.

The handshake is answered before the trigger's `auth` runs, because Meta's `GET` carries no signature: the verify token is its credential. It is answered whatever `method` the trigger accepts, since the handshake is always a `GET`.

Because the verify token is the handshake's credential, it is treated as a secret wherever the automation is read back. `GET /api/automations` replaces `verification.verifyToken` with `[redacted]` — and the trigger's top-level `secret`, the HMAC signing secret, likewise, exactly as it does the secrets of the trigger's `auth` block (DEC-307).

### Acceptance Criteria

| Spec ID                                                  | Criterion                                                                                                                   | Status |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-001          | A handshake with the right verify token is answered 200 with the challenge as plain text, and runs nothing                  | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-002          | Answers 404 to a handshake with a wrong verify token, echoing nothing and running nothing                                   | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-003          | Answers 404 to a handshake whose mode is not subscribe                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-004          | A signed event posted to the same webhook still runs the automation                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-005          | The automation listing an admin reads redacts the verify token and a top-level signing secret, as it redacts the auth block | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-REGRESSION   | A Meta webhook can be subscribed and then receive signed events                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-WEBHOOK-VERIFICATION-REGRESSION-2 | The automation listing never carries a webhook secret                                                                       | ✅     |

### E2E Spec File

- `specs/automations/triggers/webhook-verification.spec.ts`

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/webhook.ts` — the optional `verification` block (`style`, `verifyToken`).
- **Runtime**: the webhook route answers the handshake before running the trigger's `auth`, and before the method check.
