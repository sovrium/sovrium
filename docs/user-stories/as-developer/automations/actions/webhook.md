# Action Types: Webhook Actions

> **Feature Area**: Automations - Webhook Actions
> **Schema**: `src/domain/models/app/automations/actions/webhook/index.ts`

---

## US-AUTOMATIONS-ACTIONS-WEBHOOK-SEND: Send Outgoing Webhook

**As a** developer,
**I want to** configure a webhook send action,
**so that** automations can dispatch outgoing HTTP webhooks to external endpoints with optional HMAC signature verification.

### Configuration

```yaml
automations:
  - name: webhook-workflow
    trigger:
      type: webhook
      method: POST
    actions:
      - name: notifyPartner
        type: webhook
        operator: send
        props:
          url: https://partner.example.com/webhooks
          method: POST
          headers:
            Content-Type: application/json
          body:
            event: user-created
            data: '{{json trigger.data}}'
          secret: $env.PARTNER_WEBHOOK_SECRET
```

### Acceptance Criteria

| Spec ID                                | Criterion                                             | Status |
| -------------------------------------- | ----------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-WEBHOOK-SEND-001 | Webhook send action sends outgoing webhooks with HMAC | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/webhook/send.ts`

---

## US-AUTOMATIONS-ACTIONS-WEBHOOK-RESPONSE: Construct Webhook Response

**As a** developer,
**I want to** configure a webhook response action,
**so that** automations can construct custom HTTP responses for synchronous webhook triggers.

### Configuration

```yaml
automations:
  - name: webhook-workflow
    trigger:
      type: webhook
      method: POST
    actions:
      - name: respondToWebhook
        type: webhook
        operator: response
        props:
          status: 200
          body: { success: true, userId: '{{trigger.data.userId}}' }
          headers:
            X-Request-Id: '{{trigger.headers.x-request-id}}'
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                          | Status |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-001 | Webhook response action constructs custom response for synchronous triggers                                                        | ✅     |
| APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-002 | a body value that is exactly one template keeps the type of the value it names, and a value mixing text with a template stays text | ✅     |
| APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-003 | a webhook response with status 302 and a templated Location header redirects the caller to exactly that address                    | ✅     |

### Typed body values

A `body` value that is exactly one `{{path}}` keeps the type of what it names: a whole record arrives as a JSON object, a number as a number, a checkbox as `true` or `false`, and a field holding no value as `null`. A path that names nothing is left out: its key is absent from the body (not `null`, so a caller can tell an empty field from a path that does not exist), and a `body` that is entirely one such path answers `{}` with the declared status. A value mixing text with a template is always a string (`APP-AUTOMATION-ACTION-WEBHOOK-RESPONSE-002`).

This action is the only way a webhook-triggered run returns step data: the trigger's default answer is the run's `id` and `status` only (`US-AUTOMATIONS-TRIGGERS-WEBHOOK`).

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/webhook/send.ts`
- **Schema**: `src/domain/models/app/automations/actions/webhook/response.ts`
