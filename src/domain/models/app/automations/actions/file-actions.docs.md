# File Actions

> Store, fetch, copy, move, list and delete files in the app's storage from a workflow, on the local disk or an object store, and attach them to records.

Use when the person asks: "save the attachment the message came with", "keep a copy of the file on the record", "move processed files to the archive folder", "delete the temporary exports".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: MESSAGING_API_KEY }, { key: INBOUND_SECRET }]
buckets: [{ name: message-files }]
tables:
  - name: messages
    fields: [{ id: 1, name: attachment, type: single-attachment, bucket: message-files }]
automations:
  - name: save-attachment
    trigger: { type: webhook, method: POST, auth: { type: hmac, secret: $env.INBOUND_SECRET } }
    actions:
      - name: saveAttachment
        type: file
        operator: upload # or download, delete, copy, move, list
        props:
          source: '{{trigger.data.body.attachment_url}}'
          bucket: message-files # the bucket of the column it goes to
          headers: { X-API-KEY: $env.MESSAGING_API_KEY } # sent with the download, never recorded
      - name: keep
        type: record
        operator: create
        props: { table: messages, data: { attachment: '{{steps.saveAttachment.key}}' } }
```

<!-- sovrium:options FileActionSchema -->

## Constraints

- `upload` (`source`, optional `path`, `bucket`, `contentType`, `headers`); `download`, `delete` (`key`); `copy`, `move` (`sourceKey`, `destinationKey`); `list` (`prefix`, optional `limit`).
- An `upload` `source` is a storage key, a `data:` URI or an `http(s)` URL. Without `bucket`, the file is temporary and an attachment column refuses it. A copy or a move keeps the source's bucket.
- `list` returns `{ key }` entries only; `prefix` is a plain string prefix (`projects/20` lists `projects/2026/brief.txt`).
- Metadata and signed links: see **File Metadata & Signed Links**. CSV and workbooks: see **CSV & Spreadsheet Files**. Images, audio, archives and text: see **Images, Audio & Archives**. PDFs and Word files come from **Document Actions**.

## Constraints on refusals

- A file larger than 100 MiB is neither stored nor read, nor are packed files over 100 MiB in total. The output carries the error, and nothing is written.
- A URL source on a private, loopback or link-local address, or redirecting to one, carries `invalid_outbound_url_<reason>`. Up to five redirects are followed; `headers` are dropped on a redirect to another origin. Use `https://`, so headers are not sent in clear.
- A `bucket` the app does not declare refuses the app at start. It is written literally, never as a template.
- A `path` with an empty, `.` or `..` segment, or a backslash, fails the step. A `path` holding a file the automation did not store is kept, and the step fails.
- A `move` onto its own key fails with `file.move destinationKey must differ from sourceKey`.

## Constraints on a run started by hand

- It reaches stored files as its starter: a file in a bucket she may not download, in a table attachment field's bucket, or attached to an AI chat, reads `Resource not found`, unless an earlier step of the run wrote it. An attachment key a `record/read` returned her is readable.
- `delete` and a `move` remove only files the run wrote, or that the bucket's `delete` permission lets her remove. A table's attachment files are never removed.
- `copy`, `move`, `generateCsv`, `compress` and `transformImage` never write over a file the run did not write.
- A file holding bytes that existed before the run cannot be attached to a record by a step that writes as nobody (a webhook, a schedule).
- `list` leaves out the keys she may not reach. An admin reaches every file.

## Prove it live

Post a message with an `attachment_url`: the messages table gains a row whose attachment opens the downloaded file.
