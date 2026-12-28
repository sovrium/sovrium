# Table Webhooks

> Outgoing HTTP on record events: which events fire, how the request is authenticated, and what the payload carries.

Use when the person asks: "notify our shipping service when an order is created", "send new leads to our CRM's webhook", "call this URL when a record changes", "sign the webhook so the receiver can trust it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: ORDER_WEBHOOK_SECRET }] # every $env a webhook reads is declared here
tables:
  - name: orders
    fields:
      - { id: 1, name: customer, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [new, shipped] }
      - { id: 3, name: total, type: decimal }
    webhooks:
      - name: order_lifecycle # unique within the table
        url: https://hooks.example.com/orders
        events: [create, update, delete]
        auth: { type: hmac, secret: '$env.ORDER_WEBHOOK_SECRET', algorithm: sha256 }
        retry: { maxAttempts: 5 }
        payload: { includeFields: [customer, status, total], includePreviousValues: true }
```

## Constraints on events and URLs

- A webhook sends a `POST` when a record is created, updated, deleted or restored. It fires once per record, whichever way the record was written.
- `events` lists `create`, `update`, `delete` and `restore`. Each is sent as `record.<event>`, with the record in `data.record`. A `restore` carries the record as restored, so a receiver mirroring deletes learns it is back.
- An update that changes only a record's many-to-many links sends `record.update` like any other.
- `sovrium seed` fires nothing, so demo data never reaches a production receiver.
- A CSV import fires one delivery per row. A table's `import: { fireEvents: false }` makes its imports silent: they send no webhook and start no record automation. Every other write still fires.
- A `url` that is not an absolute `http` or `https` URL is refused at load. A delivery to a private, loopback or link-local address fails, and so does a redirect to one. The delivery log names the refusal (`invalid_outbound_url_<reason>`).

## Constraints on authentication

- `auth` is `{ type: hmac, secret, algorithm: sha256 }`, `{ type: apiKey, key, header: X-API-Key }` or `{ type: bearer, token }`, each read from `'$env.<NAME>'`.
- Prefer `hmac` where the receiver can check it: the signature also proves nothing altered the body. The delivery log shows every header `auth` adds as `***`.
- A variable `app.env` does not declare is refused at boot and by `sovrium validate`, naming it, even when the server's environment sets it. Declare it, for instance `env: [{ key: PARTNER_WEBHOOK_SECRET }]`.

## Constraints on the payload

- In an app serving customer organisations, the message names the record's organisation in `organization`.
- `payload` starts from the whole record, whoever wrote it. Prefer `includeFields` for a third party, so a column added later stays out; `excludeFields: [internal_notes]` leaves out the fields it names.
- `includeFields` and `excludeFields` cannot both be set, and every field they name must exist (the implicit `id` counts).
- `data.record.id` is the record's id as a string, and a relationship value is the related id as a string too.
- A field whose `read` rule in `permissions.fields` admits no role is never sent, even when `includeFields` names it. A field only an admin may read is sent.
- When a delivery is sent, retried, logged and tested: **Webhook Delivery and Retries**.

## Prove it live

`POST /api/tables/orders/records` with header `X-Sovrium-Await-Deliveries: true` answers once the receiver got a `record.create` payload carrying only `customer`, `status` and `total`, with an `X-Sovrium-Delivery-Id`.

<!-- sovrium:options WebhookSchema depth=1 -->

<!-- sovrium:options WebhookAuthSchema -->

<!-- sovrium:options WebhookPayloadSchema -->
