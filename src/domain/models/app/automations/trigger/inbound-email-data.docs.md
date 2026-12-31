# Inbound Email Data

> Which relayed emails start no run and why, what a run reads of a message, and which attachments are stored.

Use when the person asks: "why didn't this email create a ticket?", "keep the attachments of each email", "reply in the same thread", "ignore newsletters and auto-replies".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets: [{ name: inbound }]
env: [{ key: INBOUND_MAIL_TOKEN }]
automations:
  - name: supplier-invoices
    trigger:
      type: email
      source: { type: relay, token: $env.INBOUND_MAIL_TOKEN }
      attachments: { bucket: inbound } # without it, attachments are listed, none stored
      lists: accept # let mailing-list mail through
    actions:
      - name: note
        type: email
        operator: send
        props:
          {
            to: accounts@riverside.example,
            subject: '{{trigger.data.subject}}',
            body: '{{trigger.data.from.address}} sent a message.',
          }
```

## Constraints on skips

- Recorded and skipped for the first reason that applies, with `{ "status": "skipped", "reason" }`. Automatic replies, delivery reports and the app's own mail are always skipped: answering them would start a mail loop.
- `duplicate`: a `Message-ID` this automation already received within its retention; a redelivery runs once. Copies delivered at once start one run.
- `auto-reply`: `Auto-Submitted` other than `no`, `Precedence: auto_reply`, or `X-Autoreply` / `X-Autorespond`.
- `bounce`: `Return-Path: <>`, a delivery-status report, or a sender named `mailer-daemon` or `postmaster`.
- `own`: a sender equal to `SMTP_FROM` or to a `from` an `email/send` step of the app writes.
- `list`: a `List-Id` header, or `Precedence: bulk`, `list` or `junk`, unless `lists: accept`.
- `not-addressed`: with `to` declared, no `To` or `Cc` address is listed (case ignored; `support+refunds@` reaches `support@`).
- `sender-limit`: 20 runs from that sender in the last hour. `daily-limit`: 500 runs from mail since midnight UTC. `too-complex`: past the parser's bounds (parts, nesting, headers).
- On SQLite the per-automation lock lives in the server process: two servers on one SQLite file are not supported.

## Constraints on run data

- `trigger.data`: `messageId`, `inReplyTo`, `references` (no angle brackets); `threadId` (first id of `References`, else `In-Reply-To`, else its own; shared by a conversation); `from` `{ address, name }` as claimed; `sender.verified`; `to`, `cc`, `replyTo` lists; `subject`; `date` (ISO 8601, else arrival time).
- `text` (plain part, else the HTML's text, cut at 100,000 characters, `truncated`); `html` sanitised: nothing loads a remote resource, links stay as text.
- `attachments`: `[{ name, contentType, size, fileId?, skipped? }]`. A mail run has no `trigger.user`; it runs as the automation.
- Not stored: `too-many` (past `limits.attachments`, 10 by default, 20 at most); `too-large` (past `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES`, 5 MiB, 25 MiB at most); `type-mismatch` (bytes not the claimed type); `not-accepted` (the bucket refuses the type; a bucket with no `allowedMimeTypes` never receives HTML, SVG or JavaScript).

## Prove it live

Relay an out-of-office reply: the answer is `202` with `"reason": "auto-reply"` and no run. A message with a PDF lists it with a `fileId`.
