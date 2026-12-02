# Webhook & Cron Triggers

> The two triggers that fire without anyone using your app: an external system calling in, or the clock.

## Webhook trigger

A webhook trigger exposes `/api/automations/{name}/webhook` and starts the automation when a request hits it.

```yaml
# Requires env: [{ key: STRIPE_SIGNING_SECRET }] at the top of the app
trigger:
  type: webhook
  method: [POST]
  auth: { type: hmac, scheme: stripe, secret: $env.STRIPE_SIGNING_SECRET }
  deduplicationKey: '{{trigger.data.body.id}}' # drop a redelivery of the same event
  deduplicationWindow: 600 # seconds, 300 by default
```

**Webhook Authentication** covers `auth`, provider signatures and subscription handshakes.

<!-- sovrium:options WebhookTriggerSchema -->

:::details Rate limits and warnings

- A webhook with no `auth` and no `rateLimit` accepts 120 calls per minute from one address. The 121st answers `429` with `Retry-After`. A declared `rateLimit` (`window` is an alias of `windowSeconds`) replaces that budget.
- A call that would leave more than 100 runs waiting for a concurrency slot answers `503` with `Retry-After` and starts nothing.
- A public webhook whose steps send to an address read from `trigger.data` (email recipients, an invite, SMS numbers, an `http` URL's host) prints a warning at start and in `sovrium validate`: anyone can make the app send there. Write the destination in the step, or authenticate the webhook.
- A trigger with a `protocol` receives telemetry at that protocol's paths instead; see **Telemetry Ingest**.

:::

### The caller waits for the run

By default the request stays open until the run ends, so a slow automation is a slow response. Set `respondImmediately: true` for a sender that only needs a fast `202`: most payment and repository providers retry a slow delivery.

The default answer names the run and nothing it read. A failed step answers `500` with the same keys.

```json
{ "id": "550e8400-e29b-41d4-a716-446655440000", "status": "completed" }
```

### Answering with data

A `webhook/response` action answers exactly the status, headers and body it declares. Its templates see every earlier step.

```yaml
automations:
  - name: lookup-contact
    trigger: { type: webhook, method: POST }
    actions:
      - name: lookup
        type: record
        operator: read
        props: { table: contacts, id: '{{trigger.data.contactId}}' }
      - name: answer
        type: webhook
        operator: response
        props:
          status: 200
          headers: { X-Lookup: contacts }
          body:
            contact: '{{steps.lookup.record}}' # the whole record, as a JSON object
            score: '{{steps.lookup.record.score}}' # 42, a number
            summary: 'Contact {{steps.lookup.record.name}}' # mixed text: a string
```

A body value that is exactly one template keeps its type; a template that names nothing leaves its key out.

:::details What the answer hides or adds

- A whole record carries every field the step read. Name the fields to return when some are not the caller's to see.
- A write-only field reads `***` unless the trigger names it in `revealWriteOnly`, which only a webhook authenticating a machine may declare.
- `trigger.response` also shapes the answer, but its templates see only `{{run.id}}` and `{{trigger.data.*}}`; `{{steps.*}}` renders empty there. `webhook/response` wins when both are set. Its `status` also replaces the `500` of a failed step.
- A header holding a control character or a character above U+00FF (such as `€`) is left out of the answer.
- On a `GET` webhook, a declared `2xx` answer carries an `ETag`. A caller sending it back in `If-None-Match` gets `304` with no body. The run still runs on every pull; pair it with `history: none`.
- `<`, `>` and `&` in the JSON body are written `<`, `>` and `&`.
- With `respondImmediately: true`, the answer is `202` with `{ "id", "runId" }` only.
- Every answer carries `X-Sovrium-Wrote`, naming the tables the run wrote. A caller may send `X-Sovrium-Mutation-Id` to have the run's change events carry it back; see **Real-Time Subscriptions**.

:::

### What the payload looks like

The request is under `{{trigger.data.body.*}}`, `{{trigger.data.headers.*}}` and `{{trigger.data.query.*}}`, with `method`, `path` and `ip` beside them. A scalar body field is also at `{{trigger.data.<field>}}`.

```yaml
props: { table: orders, data: { reference: '{{trigger.data.body.order.reference}}' } }
```

A JSON or untyped body arrives parsed, a form-encoded body as its fields, a multipart body as its text parts. A file part arrives as its `name`, `type` and `size`, never its content.

:::details What the run keeps of a request

- A credential header (the one `auth` reads, or any name holding `authorization`, `cookie`, `token`, `secret`, `signature`, `api-key` or `password`) reads `***`.
- The body is recorded as received, for whoever may read the run. Send a credential your steps need from `$env`, never in the body.
- `{{trigger.user.*}}` names the caller of an API key or a `session` webhook. A posted `user` field lands under `{{trigger.data.*}}`, never there.

:::

## Cron trigger

A cron trigger runs the automation on a schedule, in a five-field cron expression, a six-field one with seconds, or plain English.

```yaml
trigger:
  type: cron
  expression: '0 9 * * 1-5' # or: every weekday at 9:00
  timezone: Europe/Paris
```

Set `timezone` whenever the schedule follows working hours: `Europe/Paris` stays at 09:00 through daylight-saving changes, where `UTC` drifts an hour. Without it, the schedule reads `SOVRIUM_TIMEZONE` (UTC when unset).

<!-- sovrium:options CronTriggerSchema -->

Plain-English schedules read like these:

```text
every 30 seconds          every 15 minutes         every 2 hours
every day at 18:00        every weekday at 9:30am  every weekend day at 10:00
every monday, wednesday and friday at 8:00         on the 1st of every month at 07:00
```

:::details When a schedule is refused

- `@daily`, `@hourly` and `@weekly` do not exist. Write `0 0 * * *` or `0 * * * *`.
- A step of zero (`*/0`) is refused.
- A count must divide its unit: 1, 2, 3, 4, 5, 6, 10, 12, 15, 20 or 30 seconds or minutes, and 1, 2, 3, 4, 6, 8 or 12 hours. The refusal names the nearest counts that work.
- A phrase outside the grammar fails `sovrium validate`, naming the phrase. There is no "every other day" and no "last day of the month"; write a cron expression.
- A day the month lacks is skipped (`on the 31st`).

:::
