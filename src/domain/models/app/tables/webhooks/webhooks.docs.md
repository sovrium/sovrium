# Table Webhooks

> Outgoing HTTP on record events: which events fire, how the request is authenticated, how a failure is retried, and what the payload carries.

Add `webhooks` to a table to send a `POST` when a record is created, updated, deleted or restored. It fires once per record, whichever way the record was written.

```yaml
webhooks:
  - name: order_created # unique within the table
    url: https://hooks.example.com/orders
    events: [create]
```

`sovrium seed` fires nothing, so demo data never reaches a production receiver.

:::details When a URL is refused

- A `url` that is not an absolute `http` or `https` URL is refused at load.
- A delivery to a private, loopback or link-local address fails, and so does a redirect to one. The delivery log names the refusal (`invalid_outbound_url_<reason>`).

:::

## Events

`events` lists `create`, `update`, `delete` and `restore`. Each is sent as `record.<event>`, with the record in `data.record`. A `restore` carries the record as restored, so a receiver mirroring deletes learns it is back.

An update that changes only a record's many-to-many links sends `record.update` like any other.

## Authentication

`auth` secures the request. Take the secret from an environment variable the app declares in `app.env`:

```yaml
# Requires env: [{ key: PARTNER_WEBHOOK_SECRET }, { key: SERVICE_API_KEY }, { key: API_BEARER_TOKEN }] at the top of the app
webhooks:
  - name: order_created
    url: https://hooks.example.com/orders
    events: [create]
    auth: { type: hmac, secret: '$env.PARTNER_WEBHOOK_SECRET', algorithm: sha256 }
  - name: order_shipped
    url: https://hooks.example.com/shipments
    events: [update]
    auth: { type: apiKey, key: '$env.SERVICE_API_KEY', header: X-API-Key }
  - name: order_cancelled
    url: https://hooks.example.com/cancellations
    events: [delete]
    auth: { type: bearer, token: '$env.API_BEARER_TOKEN' }
```

Prefer `hmac` where the receiver can check it: the signature also proves nothing altered the body. The delivery log shows every header `auth` adds as `***`.

:::details When an `$env` reference is refused

- A variable `app.env` does not declare is refused at boot and by `sovrium validate`, naming it, even when the server's environment sets it. Declare it, for instance `env: [{ key: PARTNER_WEBHOOK_SECRET }]`.

:::

## Imports

A CSV import fires one delivery per row. To keep a large import from notifying customers, make the table's imports silent:

```yaml
tables:
  - name: contacts
    fields:
      - { name: email, type: email }
    import: { fireEvents: false }
```

An import then sends no webhook and starts no record automation. Every other write still fires.

## Delivery

A delivery is saved with its record and sent in the background, so the write answers at once. The answer lists the deliveries it owes in `X-Sovrium-Delivery-Ids`. Send `X-Sovrium-Await-Deliveries: true` with a write to wait for them, at most three seconds.

Every request carries an `X-Sovrium-Delivery-Id`, the same on every attempt of one delivery. A receiver may see a delivery twice, so it should skip an id it already processed. Deliveries are not ordered: read the payload's `timestamp` when order matters.

:::details What the delivery log shows

- A success is logged once as `success`. After `1 + maxAttempts` failed attempts, the delivery is logged once as `failed`. A delivery waiting for a retry is not in the log yet.
- Retries survive a server restart. A later retry runs within about a minute of its time.
- Entries are kept seven days, then deleted.
- Erasing an account removes every delivery about its records, sent or still owed.

:::

## Retry policy

With no `retry`, a webhook retries three times within seconds:

```yaml
retry: { maxAttempts: 5 } # the only key; 0 turns retrying off
```

:::details When a retry policy is refused

- A `retry` block without `maxAttempts` is refused: write the count whenever you write the block.
- `maxAttempts` counts retries after the first failure. At most 10. A policy past the bound is refused, naming the key and the bound.
- Each retry waits a random time that doubles each attempt, at most sixty seconds.
- A `429` or `503` with `Retry-After` is tried again after exactly that wait, at most one hour. A long wait survives a restart.

:::

## Payload

`payload` shapes what is sent. It starts from the whole record, whoever wrote it. Prefer `includeFields` for a third party, so a column added later stays out:

```yaml
payload: { includeFields: [customer, status, total], includePreviousValues: true }
```

`data.record.id` is the record's id as a string, and a relationship value is the related id as a string too.

:::details Fields that are never sent, and refusals

- A field whose `read` rule in `permissions.fields` admits no role is never sent, even when `includeFields` names it. A field only an admin may read is sent.
- `includeFields` and `excludeFields` cannot both be set, and every field they name must exist (the implicit `id` counts).

:::

## Managing webhooks over the API

Five routes list a table's webhooks, read a webhook's delivery log and one delivery, retry a delivery and send a test. Only admin-equivalent roles may use them (see **Roles & RBAC**). A retry sends the stored payload again as a new delivery. A test sends a `webhook.test` payload of sample values. Neither changes a record.

:::details Who gets refused

- Any other signed-in caller gets `404`, as for a missing table, and a retry or test sends nothing.
- A caller without a session gets `401`.
- On an app without `auth`, every visitor gets `404`.

:::

## A full example

```yaml
# Requires env: [{ key: ORDER_WEBHOOK_SECRET }] at the top of the app
webhooks:
  - name: order_lifecycle
    url: https://hooks.example.com/orders
    events: [create, update, delete]
    auth: { type: hmac, secret: '$env.ORDER_WEBHOOK_SECRET', algorithm: sha256 }
    retry: { maxAttempts: 5 }
    payload: { excludeFields: [internal_notes], includePreviousValues: true }
```

## Configuration

<!-- sovrium:options WebhookSchema depth=1 -->

<!-- sovrium:options WebhookAuthSchema -->

<!-- sovrium:options WebhookRetrySchema -->

<!-- sovrium:options WebhookPayloadSchema -->
