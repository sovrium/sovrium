# Webhook Answers

> What a webhook's caller gets back: waiting for the run, answering at once, or answering with data the steps computed.

Use when the person asks: "the webhook should return the contact", "answer Stripe straight away", "my caller times out", "return a 200 with our own body".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: contacts
    fields: [{ id: 1, name: name, type: single-line-text }, { id: 2, name: score, type: integer }]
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

## Constraints on waiting

- By default the request stays open until the run ends, up to 8 seconds (two seconds before the shorter of `SOVRIUM_REQUEST_IDLE_TIMEOUT_S` and `API_TIMEOUT_MS`, at their defaults). Still running then: `202` with `{ "id", "runId", "status": "running" }`, and it finishes in the background.
- `respondImmediately: true` answers `202` with `{ "id", "runId" }` at once: for a sender that retries a slow delivery (most payment and repository providers).
- The default answer is `{ "id", "status": "completed" }`, naming nothing the run read. A failed step answers `500` with the same keys.
- A call made while every `concurrency` slot is taken waits for one within the same 8 seconds; not ended by then, `202` with `"status": "queued"`.
- A `202` means accepted. Do not retry it: a retry starts a second run. Follow it at `GET /api/automations/runs/{id}`, or declare a `deduplicationKey`.

## Constraints on `webhook/response`

- It answers exactly the status, headers and body it declares; its templates see every earlier step. Its `status` also replaces the `500` of a failed step.
- A body value that is exactly one template keeps its type; a template naming nothing leaves its key out. `<`, `>` and `&` in the JSON body are written as escapes.
- A whole record carries every field the step read: name the fields when some are not the caller's to see. A write-only field reads `***` unless the trigger names it in `revealWriteOnly`, which only a webhook authenticating a machine may declare.
- `trigger.response` also shapes the answer, but its templates see only `{{run.id}}` and `{{trigger.data.*}}`; `webhook/response` wins when both are set.
- Left out: a header holding a control character or a character above U+00FF (such as `€`).
- On a `GET` webhook, a declared `2xx` carries an `ETag`; a caller sending it in `If-None-Match` gets `304`. The run still runs on every pull: pair it with `history: none`.
- A `webhook/response` step running after a `202` answers nobody; its output stays in the run history.
- Every answer carries `X-Sovrium-Wrote`, naming the tables the run wrote. A caller may send `X-Sovrium-Mutation-Id` to have the run's change events carry it back (**Real-Time Subscriptions**).

## Prove it live

`curl -X POST -d '{"contactId": "<id>"}' -H 'content-type: application/json' https://<app>/api/automations/lookup-contact/webhook` answers `200`, header `X-Lookup: contacts`, and the contact's score as a number.
