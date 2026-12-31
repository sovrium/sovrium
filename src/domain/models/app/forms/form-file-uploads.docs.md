# Form File Uploads

> Collecting files through a form: the attachment field's upload options and what refuses a file.

Use when the person asks: "applicants should upload their CV", "only accept PDFs up to 10 MB", "let people take a photo with their phone", "a drag-and-drop area for files".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets:
  - { name: applications, maxFileSize: 10485760 }
forms:
  - id: 1
    name: apply
    title: Job Application
    submitTo: { storeSubmission: true }
    fields:
      - { kind: standalone, name: full_name, inputType: short-text, required: true }
      - kind: standalone
        name: resume
        inputType: attachment
        label: Resume
        required: true
        accept: 'application/pdf,.doc,.docx' # MIME types or extensions
        maxFileSize: 10485760 # bytes per file, inclusive
        dropZone: true # drag-and-drop area instead of a button
        pickerLabel: Upload your CV
```

## Constraints

- The same options work on a standalone `attachment` field and on a field bound to an attachment column. `capture: user` or `environment` opens a phone's front or rear camera.
- A table-bound field is single or multiple as its column is: it submits one object or `null`, or an array.
- A type outside `accept` is refused on the page and by the server (`400`). Over `maxFileSize`, or the bucket's cap: refused before upload and by the server (`413`), at once as it arrives. Nothing of the submission is stored.
- Files are written to a temporary file while they arrive, never held whole in memory.
- The type is judged by content: an archive renamed `report.pdf` is refused by `application/pdf`. `image/*` does not admit SVG; name `image/svg+xml` or `.svg`.
- The bucket's `maxFileSize` and `allowedMimeTypes` apply too, and so does `STORAGE_MAX_FILE_SIZE`. Past `STORAGE_MAX_TOTAL_SIZE`: `507`.
- A field takes one file, or its `maxFiles`; a multiple-file field that names none takes 100. Files already stored that an answer names count too, and so do those an edit keeps. One more, or a file under a name the form does not declare, refuses the whole submission (`400`).
- An answer names a stored file only when the sender may download it from the question's bucket, or when this submission already holds it. Anything else is refused (`400`), under the question.
- A question mapped onto a file column is held to that column's types, size and number.
- A refused submission or edit keeps none of its files.
- Refused at load: `capture` on a field that takes no file.
- A storage failure answers `500` (`upload_failed`) and logs the cause. A `504` writes nothing, files included, unless the cut lands during the commit: read before resending, or resend with the same idempotency key.
- Buckets, metadata and audio recording: **Where Form Files Land**.

## Prove it live

Upload a 12 MB PDF on `/forms/apply`: it is refused before upload; a 2 MB PDF is accepted.
