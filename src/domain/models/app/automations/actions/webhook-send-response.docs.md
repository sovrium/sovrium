# Outgoing Webhooks & Responses

> Post a signed outgoing webhook from a workflow, and write the answer an inbound webhook's caller receives.

Use when the person asks: "tell our other system when an order is created", "send a signed webhook to the partner", "answer the caller with the new record's id", "redirect the visitor after the form posts".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: OUTGOING_WEBHOOK_SECRET }, { key: INBOUND_SECRET }]
automations:
  - name: order-intake
    trigger:
      type: webhook
      method: POST
      auth: { type: hmac, secret: $env.INBOUND_SECRET }
    actions:
      - name: notifyDownstream
        type: webhook
        operator: send
        props:
          url: 'https://hooks.example.com/orders'
          event: order.created
          data: { id: '{{trigger.data.body.id}}' }
          secret: $env.OUTGOING_WEBHOOK_SECRET
      - name: ack
        type: webhook
        operator: response
        props: { status: 200, body: { ok: true, id: '{{trigger.data.body.id}}' } }
```

<!-- sovrium:options WebhookActionSchema -->

## Constraints

- `webhook/send` posts outgoing HTTP from a run, under the same address rules as `http` (see **HTTP Failures & Limits**).
- `webhook/response` is the only way a webhook-started run hands back data; without it the caller gets the run's `id` and `status`.
- A body value that is exactly one template keeps its type.
- Redirect with `status: 302` and a templated `Location` header.
- `response` in a run no webhook started has nothing to answer.
- Three things are called webhook: the webhook **trigger** receives inbound HTTP and starts an automation; `webhook/send` posts outgoing HTTP from a run; a **table** webhook fires on a record event, with no automation.

## Prove it live

Post a signed `{ "id": "A-1042" }` to the trigger: the caller receives `{ "ok": true, "id": "A-1042" }`, and the run history shows `notifyDownstream` delivered.
