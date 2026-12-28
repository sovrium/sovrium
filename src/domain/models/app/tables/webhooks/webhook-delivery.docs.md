# Webhook Delivery and Retries

> How a table webhook is delivered in the background, retried after a failure, logged, and managed or tested over the API.

Use when the person asks: "retry the webhook more times when our server is down", "did the webhook reach our CRM", "resend a failed webhook", "send a test webhook".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: orders
    fields: [{ id: 1, name: status, type: single-line-text }]
    webhooks:
      - name: order_created
        url: https://hooks.example.com/orders
        events: [create]
        retry: { maxAttempts: 5 } # the only key; 0 turns retrying off
```

## Constraints on delivery

- A delivery is saved with its record and sent in the background, so the write answers at once. The answer lists the deliveries it owes in `X-Sovrium-Delivery-Ids`. Send `X-Sovrium-Await-Deliveries: true` with a write to wait for them, at most three seconds.
- Every request carries an `X-Sovrium-Delivery-Id`, the same on every attempt of one delivery. A receiver may see a delivery twice, so it should skip an id it already processed.
- Deliveries are not ordered: read the payload's `timestamp` when order matters.
- A success is logged once as `success`. After `1 + maxAttempts` failed attempts, the delivery is logged once as `failed`. A delivery waiting for a retry is not in the log yet.
- Retries survive a server restart. A later retry runs within about a minute of its time.
- Entries are kept seven days, then deleted. Erasing an account removes every delivery about its records, sent or still owed.

## Constraints on retries

- With no `retry`, a webhook retries three times within seconds.
- A `retry` block without `maxAttempts` is refused: write the count whenever you write the block.
- `maxAttempts` counts retries after the first failure. At most 10. A policy past the bound is refused, naming the key and the bound.
- Each retry waits a random time that doubles each attempt, at most sixty seconds.
- A `429` or `503` with `Retry-After` is tried again after exactly that wait, at most one hour. A long wait survives a restart.

## Constraints on managing webhooks over the API

- Five routes list a table's webhooks, read a webhook's delivery log and one delivery, retry a delivery and send a test. Only admin-equivalent roles may use them (**Roles & RBAC**), from a session opened with a passkey when `auth.passkeys.requireForAdmin` is on.
- A retry sends the stored payload again as a new delivery. A test sends a `webhook.test` payload of sample values. Neither changes a record.
- Any other signed-in caller gets `404`, as for a missing table, and a retry or test sends nothing. A caller without a session gets `401`. On an app without `auth`, every visitor gets `404`.

## Prove it live

With the receiver down, create an order: the write answers at once with `X-Sovrium-Delivery-Ids`. Bring the receiver back: it gets the delivery with the same `X-Sovrium-Delivery-Id`, and the delivery log shows it once as `success`.

<!-- sovrium:options WebhookRetrySchema -->
