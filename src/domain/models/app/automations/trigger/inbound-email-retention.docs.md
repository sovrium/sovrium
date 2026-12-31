# Inbound Email Retention

> How long relayed emails and their runs are kept, and how an administrator exports or erases the mail of one address.

Use when the person asks: "how long do we keep the emails?", "a customer wants a copy of the emails we hold", "delete everything this person sent us", "GDPR request on inbound mail".

## Operation

No operation ships for this yet: edit the config below, then call the admin routes.

## Config

```yaml
env: [{ key: INBOUND_MAIL_TOKEN }]
automations:
  - name: support-inbox
    trigger:
      type: email
      source: { type: relay, token: $env.INBOUND_MAIL_TOKEN }
      retentionDays: 90 # 30 by default, 1 to 365
    actions:
      - {
          name: note,
          type: email,
          operator: send,
          props:
            {
              to: support@riverside.example,
              subject: '{{trigger.data.subject}}',
              body: 'New mail.',
            },
        }
```

```bash
curl -fsS -X POST https://<app>/api/admin/inbound-mail/export -d '{ "address": "lea@riverside.example" }'
curl -fsS -X POST https://<app>/api/admin/inbound-mail/erase -d '{ "address": "lea@riverside.example" }'
```

## Constraints

- Each accepted message leaves one ledger line (ids, sender, subject cut at 200 characters, size, time, outcome), never its body or token.
- After `retentionDays` the line and every run the message led to are deleted (the run it started, that run started again, and the runs these started), with its stored files that no record names. A file a record names stays with that record. A removed automation's mail follows the same rule after 30 days.
- Only administrators may call the routes; anyone else gets `404`.
- `export` lists every stored message from the address, oldest first, with its attachments and `verified`. An unverified message may have been sent by someone else.
- `erase` hard-deletes the messages, verified or not, their files and every run they led to, and answers `{ "erased": { "messages", "files", "runs" } }`. Their files go even when a record names them. It finds the files of messages still kept only: a file whose message already left by age is erased with its record.
- Each writes an audit entry (`inbound_mail.exported`, `inbound_mail.erased`) with counts, never the address.
- An account's own export lists the mail its verified address sent, under `inboundEmails`; erasing the account erases it.

## Prove it live

`erase` for an address that sent two messages answers `{ "erased": { "messages": 2, … } }`, and `export` for it then lists nothing.
