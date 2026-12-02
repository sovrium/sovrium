# Attachment Fields & Storage

> An attachment field stores a reference, not a file: which bucket the bytes land in, what the column actually holds, and why a returned URL is not a durable handle.

An attachment field stores a file's key; the file lives in a bucket. `bucket` names one of yours, else the built-in `system` bucket.

```yaml
tables:
  - id: 1
    name: contracts
    fields:
      - id: 1
        name: document
        type: single-attachment
        bucket: documents
        allowedFileTypes: [application/pdf] # the bucket's allowedMimeTypes applies too
        maxFileSize: 10485760 # so does the bucket's maxFileSize
```

With `storeMetadata`, the column holds an object describing the stored file instead of its key.

:::details When the field or a value is refused

- A `bucket` the app does not declare is refused by `validate` and at start: `Table '<table>' field '<field>' references undefined bucket '<name>'`. `system` and `avatars` are always accepted.
- A key uploaded to another bucket, one the writer may not download, or one storage never recorded answers `400`, without saying whether the file exists.
- The key of a file attached to an AI chat is refused in every record.
- Attaching a file shares it with every reader of the record. In a bucket whose `download` admits every signed-in caller, any writer can attach any of its files: give `download` a condition naming who owns them.
- An inline `{ name, content }` value whose `content` is not base64, whose `name` holds `/`, `\` or `..`, or that breaks the field's or the bucket's limits, or `maxFiles`, answers `400` naming the column.
- An update checks every attachment it carries as a new reference, so an echoed legacy key can be refused. Leave unchanged attachment columns out of an update.

:::

:::details Attaching files from an automation

- A record step running as a person (`runAs: triggering-user`, or a run started by hand) is judged on that person's download right.
- A step acting for nobody (a webhook, a schedule, a record event) may attach only an inline value or a file an earlier step of the same run stored in the field's bucket. Files copied or moved in the run count as older files.
- The run keeps its files across a pause, unless a file changed meanwhile. An `automation/call` child run starts with none of its caller's files.
- A refused reference fails the step and writes nothing.

:::

## What a read returns

A read adds a link to each attachment. On a private bucket it is a signed URL valid for an hour:

```json
{
  "id": 1,
  "fields": {
    "document": {
      "key": "9f3c1e2a-7b44-4d10-9e21-8a6f0c1d2e3b-contract.pdf",
      "signedUrl": "https://app.example.com/api/buckets/documents/signed?path=…&op=download&expires=…&token=…",
      "signedUrlExpiresAt": "2026-04-05T11:00:00Z"
    }
  }
}
```

A public bucket, or `STORAGE_DEFAULT_ACCESS=public`, gives a plain `url` that never expires.

Keep the key, not the URL, and re-read the record for a fresh link. On a page, `$record.<attachment>` gives the same link, minted for each page view.

:::details What a `storeMetadata` value holds

- The file's `filename`, its `mimeType` (read from its content, not its name), its `size` in bytes and its `url`, `/api/buckets/<bucket>/files/<key>`. The key is the last segment of that `url`.
- A read from a private bucket adds `key`, `signedUrl` and `signedUrlExpiresAt`. A read from a public bucket returns the object as stored.
- A file sent through a form is stored with its key too, so its readers get the same signed link.

:::

## Images on an attachment

Append transform parameters to a signed URL; it stays valid.

```text
<signedUrl>&width=150&height=150&fit=inside
```

When files go away: **File Lifecycle & Quotas**.
