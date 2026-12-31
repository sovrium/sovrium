# Email Trigger

> Start an automation from each email your own mail server relays: sanitised HTML, typed attachments, loop protection, and a sender only your server verifies.

Use when the person asks: "turn emails to support@ into tickets", "when a supplier emails an invoice, file it", "process the messages our inbox receives", "create a request from each email".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: INBOUND_MAIL_TOKEN, description: Bearer token the mail server sends, required: true }]
buckets: [{ name: inbound }]
tables:
  - name: tickets
    fields:
      - { id: 1, name: requester, type: email }
      - { id: 2, name: subject, type: single-line-text }
      - { id: 3, name: description, type: long-text }
automations:
  - name: support-inbox
    trigger:
      type: email
      source: { type: relay, token: $env.INBOUND_MAIL_TOKEN }
      to: [support@riverside.example]
      attachments: { bucket: inbound }
      authservId: mx.riverside.example # your mail server's name, for sender.verified
      limits: { attachments: 10 }
      retentionDays: 30
    actions:
      - name: openTicket
        type: record
        operator: create
        props:
          table: tickets
          data:
            {
              requester: '{{trigger.data.from.address}}',
              subject: '{{trigger.data.subject}}',
              description: '{{trigger.data.text}}',
            }
```

<!-- sovrium:options EmailTriggerSchema -->

The mail server keeps receiving the mail and posts each message to `POST /api/automations/<name>/email` with `Content-Type: message/rfc822` and `Authorization: Bearer <token>` (a Postfix pipe: `curl -fsS -X POST https://<app>/api/automations/support-inbox/email -H 'Content-Type: message/rfc822' -H "Authorization: Bearer $INBOUND_MAIL_TOKEN" --data-binary @-`).

## Constraints on the relay

- Accepted: `202` with `{ "status": "started", "runId" }` or `{ "status": "skipped", "reason" }`; the run starts after the answer.
- `404`, the same for all: a missing or wrong token, an automation that is not an email relay, disabled or absent. More than 20 such refusals from one address in a minute: `429` with `Retry-After`; a request with the right token never counts.
- `429` with `Retry-After`: past `API_IP_RATE_LIMIT`. A server relaying large volumes: raise it or give the mail server its own address. `503` with `Retry-After: 300`: an automation paused by an operator. The mail server keeps a `429` or `503` message queued and loses nothing.
- `415`: a body not labelled `message/rfc822`. `413`: larger than `SOVRIUM_EMAIL_INBOUND_MAX_BYTES` (10 MiB, `10485760`), read no further. `400`: bytes that are not a message (no header block, no `From`). No refusal records anything or starts a run.
- Refused at start: an `attachments.bucket` the app does not declare; an `agentAllow` entry other than `record.create` and `record.update`; a `to` entry that is not an address; a literal token, or one under 32 characters (`openssl rand -hex 32`); a size variable that is not a whole number of bytes from 1024 to 26214400, named.
- Skipped messages and what a run reads: **Inbound Email Data**. Trusting the sender and the agents a message starts: **Inbound Email Safety**. Retention, export, erasure: **Inbound Email Retention**.

## Prove it live

Pipe a saved `.eml` file through the `curl` above: it answers `202` with a `runId`, and `tickets` holds one record from that sender.
