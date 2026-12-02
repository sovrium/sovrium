# Form File Uploads

> Collecting files through a form: the attachment field's upload options, which bucket they land in, and the metadata shape a submission carries.

An attachment field collects files into your own storage. It checks type and size before uploading, shows progress and previews, and submits one metadata object per file.

```yaml
buckets:
  - name: applications
    maxFileSize: 10485760

forms:
  - id: 1
    name: apply
    title: Job Application
    path: /apply
    submitTo: { table: applications }
    fields:
      - { kind: standalone, name: full_name, inputType: short-text, required: true }
      - kind: standalone
        name: resume
        inputType: attachment
        label: Resume
        required: true
        accept: 'application/pdf,.doc,.docx'
        maxFileSize: 10485760 # bytes per file
        dropZone: true # a drag-and-drop area instead of a button
```

## Configuring an attachment field

The same options work on a standalone field with `inputType: attachment` and on a field bound to an attachment column.

| Property      | Does                                                                                   |
| ------------- | -------------------------------------------------------------------------------------- |
| `accept`      | Limits the picker and the drop zone by MIME type or extension                          |
| `maxFileSize` | Bytes per file, inclusive                                                              |
| `maxFiles`    | How many files a multiple-file field takes                                             |
| `dropZone`    | Draws a drag-and-drop area in place of the picker button                               |
| `pickerLabel` | The picker button's text, in place of "Choose file"; accepts a `$t:` key               |
| `capture`     | Opens a phone's front (`user`) or rear (`environment`) camera instead of the file list |

A table-bound field is single or multiple as its column is. A single field submits one object or `null`; a multiple field submits an array.

:::details When a file is refused

- A type outside `accept` is refused on the page, and by the server with `400`. A file over `maxFileSize` is refused before upload, and by the server with `413`. Nothing of the submission is stored.
- A file is checked as it arrives: one past the field's `maxFileSize`, or its bucket's cap, is refused at once with `413`, without waiting for the rest of it. A file is written to a temporary file while it arrives, never held in memory whole.
- The type is judged by the file's content. An archive renamed `report.pdf` is refused by `application/pdf`.
- `image/*` does not admit SVG, which can carry a script. Name `image/svg+xml` or `.svg` to accept it.
- The bucket's own `maxFileSize` and `allowedMimeTypes` apply too, and so does `STORAGE_MAX_FILE_SIZE`.
- A submission that would pass `STORAGE_MAX_TOTAL_SIZE` is refused with `507`.
- A file posted under a name the form does not declare as a file field refuses the whole submission with `400`.
- `capture` on a field that takes no file is refused at load.
- A storage failure answers `500` (`upload_failed`) and logs the cause, naming the form.
- A submission answered `504` writes nothing, files included. Only a cut that lands while the database is committing may keep it, so read before you send it again, or send it with the same idempotency key.

:::

## Which bucket the files land in

A table-bound field uploads into the bucket its column declares. Otherwise files land in the app's first bucket, or in the built-in `system` bucket when the app declares none. A field cannot name its own bucket; bind it to a column that does, or use two forms.

```yaml
buckets:
  - name: invoices
    maxFileSize: 20971520
    allowedMimeTypes: ['application/pdf', 'image/*']

forms:
  - id: 2
    name: invoice-upload
    title: Upload Invoice
    submitTo: { automation: process-invoice }
    fields:
      - { kind: standalone, name: vendor, inputType: short-text, required: true }
      - kind: standalone
        name: document
        inputType: attachment
        accept: 'application/pdf,image/*'
        maxFileSize: 20971520
        dropZone: true
```

## The metadata a submission carries

Each file reaches the bound table, the submit automation and the submission as one object:

```typescript
type FileMetadata = {
  url: string // canonical URL into the bucket, signed when the bucket is private
  name: string // the original filename
  size: number // bytes
  mimeType: string // the detected type
}
```

For markup and common images, `mimeType` is the type detected from the content.

:::details What changes for a column, its owner and the picker's words

- A `single-attachment` column referenced by a form switches from a bare storage key to the object above. On PostgreSQL it becomes a JSON column on the next boot, and each stored key becomes `{ "key": <key> }`.
- The picker's words follow the page language. Rename them under `sovrium.form.chooseFile`, `sovrium.form.chooseFiles`, `sovrium.form.noFile` and `sovrium.form.fileCount`.
- A file a signed-in visitor sends is recorded as theirs and erased with their account.

:::

## Recording audio in the browser

`recordAudio` adds a **Record audio** button beside the picker. The recording uploads like a picked file, as `audio/webm`, or `audio/mp4` where WebM is unavailable.

```yaml
fields:
  - kind: table-field
    column: recording
    accept: 'audio/*'
    recordAudio: { maxDurationSeconds: 1800 }
```

`maxDurationSeconds` (1 to 7200) stops the recording. The recorder does not transcribe: add a record-created automation with an `ai/transcribe` step, then `record/update`.

:::details When recording fails

- If microphone access is refused, the field says so and the picker still works.
- The field's or the bucket's `maxFileSize` still limits the file.

:::
