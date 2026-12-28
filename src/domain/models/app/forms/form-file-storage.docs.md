# Where Form Files Land

> Which bucket a form's files go to, the metadata each file carries into the table and the automation, and recording audio in the browser.

Use when the person asks: "where do the uploaded invoices go?", "store the files in the invoices bucket", "let people record a voice message", "rename Choose file".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets:
  - { name: recordings, maxFileSize: 52428800, allowedMimeTypes: ['audio/*'] }
tables:
  - name: messages
    fields: [{ id: 1, name: recording, type: single-attachment, bucket: recordings }]
forms:
  - id: 2
    name: voice-message
    title: Leave a voice message
    submitTo: { table: messages }
    fields:
      - {
          kind: table-field,
          column: recording,
          accept: 'audio/*',
          recordAudio: { maxDurationSeconds: 1800 },
        }
```

## Constraints

- A field bound or mapped to a table column uploads into the bucket that column declares; otherwise files land in the app's first bucket, or the built-in `system` bucket. A field cannot name its own bucket: bind it to a column that does, or use two forms.
- Each file reaches the table, the submit automation and the submission as `{ url, name, size, mimeType }`: `url` into the bucket (signed when private), the original name, bytes, and the type detected from content.
- A `single-attachment` column referenced by a form switches from a bare storage key to that object; on PostgreSQL it becomes a JSON column on the next boot, each stored key becoming `{ "key": <key> }`.
- The picker's words follow the page language; rename them under `sovrium.form.chooseFile`, `sovrium.form.chooseFiles`, `sovrium.form.noFile`, `sovrium.form.fileCount`.
- A file a signed-in visitor sends is recorded as hers and erased with her account.
- `recordAudio` adds a Record audio button; the recording uploads as `audio/webm`, or `audio/mp4` where WebM is unavailable. `maxDurationSeconds` is 1 to 7200. The field's and bucket's `maxFileSize` still apply.
- If microphone access is refused, the field says so and the picker still works.
- The recorder does not transcribe: add a record-created automation with an `ai/transcribe` step, then `record/update`.

## Prove it live

Record ten seconds on `/forms/voice-message` and send: the new message's `recording` is an `audio/webm` file in `recordings`.
