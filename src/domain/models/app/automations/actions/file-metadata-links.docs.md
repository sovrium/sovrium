# File Metadata & Signed Links

> Read a stored file's size, type and origin without its bytes, and mint a time-limited link to download or upload a file.

Use when the person asks: "send the client a link to download the report", "who uploaded this file?", "how big is the attachment?", "give the partner a link to upload their file".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets: [{ name: reports }]
tables:
  - name: reports
    fields:
      [
        { id: 1, name: file, type: single-attachment, bucket: reports },
        { id: 2, name: client_email, type: email },
      ]
automations:
  - name: share-report
    trigger: { type: record, table: reports, events: [create] }
    actions:
      - name: info
        type: file
        operator: getMetadata
        props: { key: '{{trigger.record.file.key}}' }
      - name: link
        type: file
        operator: signUrl
        props: { key: '{{trigger.record.file.key}}', expiresIn: 86400 } # from a record, never a webhook
      - name: mail
        type: email
        operator: send
        props:
          to: '{{trigger.record.client_email}}'
          subject: 'Your report'
          body: 'Download it within 24 hours: {{steps.link.url}}'
```

## Constraints on `getMetadata`

- `getMetadata` (`key`) reads a stored file's catalogue entry, not its bytes.
- Always present: `key` (the storage key that was read), `contentType` (for example `image/png`), `size` (bytes, a number), `lastModified` (when the file was stored, an ISO 8601 timestamp).
- `uploadedBy`: the id of the user who uploaded it, signed in or through one of their API keys. Absent when nobody is recorded: an anonymous form, an automation, a seed.
- `generatedBy`: the name of the automation whose document action wrote it. Absent for any other file.

## Constraints on `signUrl`

- `signUrl` (`key`, optional `expiresIn`, `operation`, `contentType`) mints a time-limited URL for download or upload.
- A signed link points at the app itself and opens the file for anyone who holds it, until it expires (one minute to seven days).
- Never build `key` from trigger or webhook values: the sender could sign a link to any stored file. Take the key from a record the run read.
- The link appears in the run history.
- An upload URL writes into the private `system` bucket and refuses a key that already holds a file.

## Prove it live

Add a report with a file and your own address: the email's link downloads the file, and the run's `info` step shows its `size` and `contentType`.
