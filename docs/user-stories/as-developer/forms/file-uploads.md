# File Uploads

> **Feature Area**: Forms — Attachment fields
> **Schema**: `src/domain/models/app/forms/fields/index.ts`, `src/domain/models/app/forms/form-field-props.ts` (`recordAudio`), `src/domain/models/app/buckets/`
> **ADR**: 037 — speech-to-text runs on an external, operator-run endpoint (the recorder only captures; transcription is an automation step)

## US-FORMS-FILE-UPLOADS: Attachment Fields Backed by Buckets

**As a** developer,
**I want to** have form fields of kind `single-attachment` and `multiple-attachments` render file upload UI (file picker, drag-and-drop zone, accept-type filter, file-size validation, progress indicator, thumbnail preview, remove button), persist files to a configured `app.buckets[]` destination, and pass file metadata to `submitTo.table`/`submitTo.automation`/`form_submissions`,
**so that** form-only Sovrium apps can replace Jotform/Tally for resume uploads, document collection, and image submissions, with files stored on my own infrastructure (S3 / local / bytea) instead of a third-party CDN — with parity to the in-page form component's existing file-upload AC.

### Overview

This story is the one home of the upload options (`accept`, `dropZone`, `maxFiles`). An attachment column on a page form's edit form keeps only the default control. The upload pipeline and the metadata shape (`{ url, name, size, mimeType }`) are shared with that edit form.

The `kind: standalone` discriminant supports two attachment input types:

- `inputType: single-attachment` — one file per field. Submitted value is a single `{ url, name, size, mimeType }` object (or `null` when no file is selected).
- `inputType: multiple-attachments` — many files per field. Submitted value is an array of `{ url, name, size, mimeType }` objects (or `[]`).

When the field is `kind: table-field` and the underlying table column is itself `single-attachment` / `multiple-attachments`, the same upload UI is selected automatically based on the column type (per [fields.md](./fields.md) AC `APP-FORMS-017`).

The file-storage destination is configured via `app.buckets[]`. A question bound or mapped to a table field keeps its files where that field does: in the bucket the field names, else in the built-in `system` bucket. Any other question uses the first bucket the app declares, else `system`. A question names no bucket of its own. That such a file opens from the link of its record is `APP-BUCKETS-SIGNED-URLS-069`.

### Configuration

A job application with single and multiple attachments:

```yaml
buckets:
  # Storage backend and credentials are operator env (DEC-007); a bucket declares
  # only its own name, visibility and constraints.
  - name: applications
    public: false
    maxFileSize: 20971520

forms:
  - id: 1
    name: apply
    title: Job Application
    path: /apply
    submitTo: { table: applications }
    fields:
      - { kind: standalone, name: full_name, inputType: single-line-text, required: true }
      - { kind: standalone, name: email, inputType: email, required: true }

      - kind: standalone
        name: resume
        inputType: single-attachment
        label: Resume
        required: true
        accept: 'application/pdf,.doc,.docx'
        maxFileSize: 10485760 # 10 MB
        dropZone: true

      - kind: standalone
        name: portfolio
        inputType: multiple-attachments
        label: Work samples (up to 5)
        accept: 'image/*,application/pdf'
        maxFileSize: 5242880 # 5 MB per file
        maxFiles: 5
        dropZone: true
```

Routing the upload to an automation (no table — files only flow through the trigger payload):

```yaml
automations:
  - name: process-invoice
    trigger:
      type: form
      form: invoice-upload
    actions:
      - name: extract
        type: ai
        operator: extract
        props:
          input: '{{trigger.data.document.url}}'
          schema:
            amount: number
            date: string
            vendor: string

forms:
  - id: 2
    name: invoice-upload
    title: Upload Invoice
    submitTo: { automation: process-invoice }
    fields:
      - { kind: standalone, name: vendor, inputType: single-line-text, required: true }
      - kind: standalone
        name: document
        inputType: single-attachment
        accept: 'application/pdf,image/*'
        maxFileSize: 20971520
        dropZone: true
```

### Recording Audio in the Browser (`recordAudio`)

An attachment field can also **record** its file. Setting `recordAudio` adds a microphone control beside the file picker: the person presses **Record**, speaks, presses **Stop**, and the recording becomes one more file on the field — uploaded to the same bucket, shown as the same removable chip, and submitted with the same `{ url, name, size, mimeType }` metadata a picked file carries. The file picker stays available, so someone who already has a recording on their phone (an `.m4a` from a voice-memo app) uploads it instead.

```yaml
buckets:
  - name: enregistrements

tables:
  - id: 1
    name: comptes_rendus
    fields:
      - { id: 1, name: titre, type: single-line-text }
      - { id: 2, name: enregistrement, type: single-attachment, bucket: enregistrements }
      - { id: 3, name: transcription, type: long-text }

forms:
  - id: 1
    name: comptes-rendus
    title: Compte rendu de réunion
    submitTo: { table: comptes_rendus }
    fields:
      - { kind: table-field, column: titre, required: true }
      - kind: table-field
        column: enregistrement
        accept: 'audio/*'
        recordAudio:
          maxDurationSeconds: 5400 # 90 minutes; the default and ceiling is 7200 (two hours)
```

Behaviour the recorder guarantees:

- **Format**: the browser records `audio/webm` (Opus) where it can, and `audio/mp4` where it cannot (older Safari). The stored `mimeType` is an `audio/*` type either way — never `video/webm`.
- **Duration cap**: `maxDurationSeconds` (1 to 7200, default 7200) stops the recording by itself when reached. Size is still capped by the field's or the bucket's `maxFileSize`, exactly as for a picked file.
- **Microphone refused**: when the browser or the person denies microphone access, the field shows an inline error saying so, and the file picker stays usable.
- **No transcript here**: the recorder captures and stores. Getting the text onto the record is a record-created automation with an `ai/transcribe` step followed by `record/update` — see [submission-fires-record-automations.md](./submission-fires-record-automations.md) and [../automations/actions/ai.md](../automations/actions/ai.md).

### The Picker (`pickerLabel`, `capture`)

An attachment field draws one picker, worded in the page language, never the browser's own "Choose File / No file chosen" ([DEC-1365](../../decisions.md)):

- **Without `dropZone`**: a button, then a status line. The button reads `pickerLabel` when set, otherwise "Choose file" ("Choisir un fichier" on a French page), or "Choose files" ("Choisir des fichiers") on a field that takes several. The status line reads "No file chosen" ("Aucun fichier") until a file is picked, then the file's name, or "3 files" ("3 fichiers") when several are.
- **With `dropZone: true`**: the drop zone is the picker. Clicking it opens the file chooser, dropping files on it adds them, and no second picker is drawn.
- **Keyboard and screen readers**: the browser's file input stays in the page, visually hidden. It keeps the field's label, it is the picker's one tab stop, and it names the status line as its description.
- **`capture`** (`user` or `environment`) asks a phone to open its front or rear camera instead of the file chooser; a desktop browser ignores it. It is an option of attachment fields only: `sovrium validate` refuses it on a field that takes no file, and on the page `file-upload` component.

```yaml
forms:
  - id: 3
    name: inspection
    title: Constat
    submitTo: { storeSubmission: true }
    fields:
      - kind: standalone
        name: photo
        inputType: attachment
        label: Photo du compteur
        accept: 'image/*'
        capture: environment
        pickerLabel: '$t:inspection.takePhoto'
```

### Two Forms on One Page, and a Post Without JavaScript (APP-FORMS-604 to -608)

A page may draw several forms: one in the page and one in a dialog, a contact
form beside a bug report. On a page
drawing two or more forms, each form's control ids carry its name
(`form-<formName>-field-…`), a form drawn twice keeps its copy prefix
(`embed-<n>-`) for its field errors too, and a page drawing one form keeps its
plain `field-…` ids. The names a form posts never change.

The picker is a label wrapping the hidden file input, so a click opens the
chooser with no script. A post made by the browser itself carries the
file too: a form offering an
attachment field is posted as `multipart/form-data`.

### File Metadata Shape

When the form submits, attachment values are normalized to:

```typescript
type FileMetadata = {
  key: string // storage key in the column's bucket
  url: string // `/api/buckets/<bucket>/files/<key>`
  name: string // original filename
  size: number // bytes
  mimeType: string // detected MIME type
}
```

A file sent through a form is stored with its `key`, exactly as a file written through the records API is, so it reads back the same way: a reader the table's row rule admits gets `signedUrl` and `signedUrlExpiresAt` for a private bucket, whichever surface wrote the record (APP-FORMS-641). A value an earlier release stored with a link and no key is signed from the key its link names, but only when that link names the column's own bucket (APP-BUCKETS-SIGNED-URLS-066). A reader the row rule refuses gets 404 on the record, and a bucket's file conditions still decide which links are minted.

`single-attachment` fields submit a single `FileMetadata | null`. `multiple-attachments` fields submit `FileMetadata[]`. This is the same shape consumed by `submitTo.automation` triggers (see [../automations/triggers/form.md](../automations/triggers/form.md) trigger data context).

### What the Server Enforces

The page's checks are a convenience; the submission endpoint is public and takes any multipart body, so every rule an attachment field declares is enforced again on the server, before anything is stored:

- **Type.** A file is admitted only when both its declared type and its content match the field's `accept` (and the bucket's `allowedMimeTypes`). A legacy spelling names its registered type, on the page and on the server alike: `image/jpg` and `image/pjpeg` mean `image/jpeg`, as `audio/x-m4a` means `audio/mp4`; the alias admits nothing else. Content that is markup — an HTML page, an SVG, any XML — is judged as that type whatever its name or declared type says. `image/*` does not admit `image/svg+xml`, which can carry a script: a field that wants SVG names it (`image/svg+xml` or `.svg`). A refusal is a 400 naming the field.
- **Size.** A file above the field's `maxFileSize`, or above the bucket's own limit, is refused with a 413 naming the field. The limit is the largest size accepted: a file of exactly `maxFileSize` is stored.
- **All or nothing.** Every file of a submission is checked before the first one is uploaded, so a refusal stores no object, no record and no ledger row.
- **Uploader.** A file a signed-in visitor sends is catalogued against her, which is what removes it when her account is erased; an anonymous visitor's file names nobody.
- **Declared file fields only.** A file is taken only under a field the form declares that takes a file: a standalone `attachment` input, or a table-bound field over a `single-attachment` or `multiple-attachments` column. A file under any other name, including a declared text field or an indexed name such as `portfolio[0]`, refuses the whole submission with a 400 whose message is the same for every such name and does not repeat it. The edit link of an `editAfterSubmit` form applies the same rule. A draft and a step advance store no file at all.
- **Total storage.** When the operator sets `STORAGE_MAX_TOTAL_SIZE`, a submission whose files would take the stored total past it is refused with 507, exactly as on the bucket upload endpoint. Unset, there is no total cap.
- **Streamed, never held whole.** A submission's files are received the way bucket uploads are: each file is streamed to a temporary file as it arrives and counted on the bytes received, so the field's `maxFileSize`, the bucket's limit and `STORAGE_MAX_TOTAL_SIZE` refuse a file while it is still arriving (413, 507), and the server's memory for one submission stays bounded whatever its files weigh. Its text fields are bounded as a bucket upload's are. The same rule holds, signed-in only, for the console's bucket upload, a record import, an avatar and a transcription upload.
- **Failures stay on the server.** When storage itself fails, the visitor gets a 500 with a generic message; the cause is written to the server log for the operator.

### A submission answered by a deadline keeps nothing

A request the API deadline has answered writes nothing afterwards (DEC-1640 A7): the write checks, just before it commits, whether its request was already answered, and rolls back if it was; a file it stored for that write is removed. Only a cut that lands while the database is committing stays unknown: the caller was told the write failed, and it may have been kept. A submission sent again after such a cut is kept once, with or without the form's idempotency key (`-648`). A form's files also count the bytes other uploads still arriving have spooled against the storage quota (`-649`, DEC-1642 A1).

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                                                                                      | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-069                       | `inputType: single-attachment` renders a file picker; `inputType: multiple-attachments` renders a multi-file picker that supports selecting many files at once                                                                                                                                                                                 | ✅     |
| APP-FORMS-070                       | `accept` prop restricts the browser file dialog to matching MIME types and extensions (e.g. `image/*`, `application/pdf`, `.doc,.docx`)                                                                                                                                                                                                        | ✅     |
| APP-FORMS-071                       | `maxFileSize` rejects files larger than the configured byte count with an inline field-level error before upload starts                                                                                                                                                                                                                        | ✅     |
| APP-FORMS-072                       | `dropZone: true` renders a drag-and-drop area that accepts the same files as the picker; failed-type drops surface the same inline error as the picker                                                                                                                                                                                         | ✅     |
| APP-FORMS-073                       | An upload-in-progress indicator (progress bar or spinner) is visible while each file is uploading; image files render a thumbnail preview after upload, non-image files render filename + size                                                                                                                                                 | ✅     |
| APP-FORMS-074                       | Selected files can be removed before submit; for `multiple-attachments`, removing one file does not affect the others; the remove control is keyboard-accessible                                                                                                                                                                               | ✅     |
| APP-FORMS-075                       | `multiple-attachments` enforces `maxFiles`; selecting more than `maxFiles` files surfaces an inline error and prevents adding the extras                                                                                                                                                                                                       | ✅     |
| APP-FORMS-076                       | On submit, files are persisted to the bucket their question resolves to (the table field's, else the default one); the form payload contains canonical `{ url, name, size, mimeType }` metadata for each uploaded file                                                                                                                         | ✅     |
| APP-FORMS-077                       | A `required` attachment field with no file selected blocks submission with an inline field-level error; an empty `multiple-attachments` field is rejected only when `required: true`                                                                                                                                                           | ✅     |
| APP-FORMS-182                       | An attachment field with `recordAudio` renders a Record control beside its file picker; the same field without `recordAudio` renders none                                                                                                                                                                                                      | ✅     |
| APP-FORMS-183                       | A recording made with the Record control is submitted as an audio attachment: the record stores an `audio/*` MIME type and a size greater than zero                                                                                                                                                                                            | ✅     |
| APP-FORMS-184                       | `recordAudio.maxDurationSeconds` stops the recording by itself when the limit is reached, and the recording is kept as an attachment                                                                                                                                                                                                           | ✅     |
| APP-FORMS-185                       | An `.m4a` file picked on a `recordAudio` field is still uploaded and stored as `audio/mp4`                                                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-186                       | A recording is stored in the field's resolved bucket and the record links to it: the storage catalog files it under that bucket with its bytes, and the private bucket refuses an anonymous read with 404                                                                                                                                      | ✅     |
| APP-FORMS-187                       | When microphone access is denied, pressing Record shows an inline error on the field and the file picker still accepts a file                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-232                       | A finished recording satisfies `required` on its attachment field, and the form submits with it                                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-233                       | A file dropped on the drop zone satisfies `required` on its attachment field, and the form submits with it                                                                                                                                                                                                                                     | ✅     |
| APP-FORMS-234                       | Removing the only file from a `required` attachment field blocks submission with an inline required error on that field, and nothing is sent                                                                                                                                                                                                   | ✅     |
| APP-FORMS-235                       | In a one-question form, a finished recording satisfies `required` and the visitor moves on to the next question                                                                                                                                                                                                                                | ✅     |
| APP-FORMS-236                       | The Record and Stop recording buttons carry the design system's button styling (padding, rounded corners, a visible fill or border), not the bare browser button                                                                                                                                                                               | ✅     |
| APP-FORMS-237                       | A `required` attachment field left empty shows its required error inside its own field, below its own label, never under the field before it                                                                                                                                                                                                   | ✅     |
| APP-FORMS-275                       | A hand-posted file whose declared type or content is HTML is refused on an `image/*` field with 400 naming the field, and nothing is stored: no record, no object, no ledger row                                                                                                                                                               | ✅     |
| APP-FORMS-276                       | An SVG is refused on an `image/*` field with 400, whether declared as SVG or disguised as a PNG, and nothing is stored; a field that names `image/svg+xml` explicitly stores it as `image/svg+xml`                                                                                                                                             | ✅     |
| APP-FORMS-277                       | A hand-posted file above the field's `maxFileSize`, or above its bucket's `maxFileSize`, is refused with 413 naming the field and nothing is stored; a file of exactly the limit is stored                                                                                                                                                     | ✅     |
| APP-FORMS-278                       | A file a signed-in visitor uploads through a form is catalogued against her as its uploader; an anonymous visitor's file is catalogued against nobody                                                                                                                                                                                          | ✅     |
| APP-FORMS-282                       | When storage fails during a form upload, the visitor gets 500 with a generic `upload_failed` message carrying none of the storage layer's text, the cause is written to the server log, and nothing is stored                                                                                                                                  | ✅     |
| APP-FORMS-283                       | The page's file picker applies the server's rule: an SVG picked on an `image/*` field is refused at once with the field's "File type not accepted" message and nothing is uploaded, while a field that names `image/svg+xml` keeps it                                                                                                          | ✅     |
| APP-FORMS-290                       | A JPEG picked on a field whose `accept` names `image/jpg` is kept by the page (its file dialog is offered `image/jpeg`), and the submission stores it as `image/jpeg`, while a PNG picked there is still refused at once                                                                                                                       | ✅     |
| APP-FORMS-291                       | On a field whose `accept` names `image/jpg`, the server stores a JPEG sent as `image/jpeg` or as `image/pjpeg` under `image/jpeg`, and refuses a PNG with 400 naming the field, storing nothing for it                                                                                                                                         | ✅     |
| APP-FORMS-383                       | A file posted under a name the form does not declare, under a declared field that takes no file, or under an indexed undeclared name refuses the whole submission with 400 and one message that does not repeat the name; nothing is stored, not even a valid file sent with it                                                                | ✅     |
| APP-FORMS-384                       | On an app with no `auth` and no bucket, a public form with no attachment field refuses an anonymous submission carrying files with 400 and stores nothing, not even in the built-in `system` bucket                                                                                                                                            | ✅     |
| APP-FORMS-385                       | Through its edit link, a submission takes a new file on its declared attachment field, while an edit carrying a file under any other name is refused with 400 and changes and stores nothing                                                                                                                                                   | ✅     |
| APP-FORMS-386                       | A set `STORAGE_MAX_TOTAL_SIZE` applies to form uploads as to bucket uploads: a submission whose files would pass the stored total is refused with 507 and stores nothing                                                                                                                                                                       | ✅     |
| APP-FORMS-387                       | On an app with no `auth`, a visitor cannot delete or replace a file submitted through a form: the files API answers `404` to both, and the attachment keeps the bytes it was submitted with                                                                                                                                                    | ✅     |
| APP-FORMS-473                       | Without `dropZone`, an attachment field draws one picker in the page language: a "Choisir un fichier" button and an "Aucun fichier" status on a French page, the browser's file input hidden from view but still labelled, still the one tab stop, and describing itself by the status line, which shows the file's name once a file is picked | ✅     |
| APP-FORMS-474                       | A field that takes several files reads "Choose files" on its button, and its status line reads "3 files" once three files are picked                                                                                                                                                                                                           | ✅     |
| APP-FORMS-475                       | With `dropZone: true` the drop zone is the field's only visible picker: clicking it opens the file chooser, no other button or browser file control is visible, and the file picked through it is listed on the field                                                                                                                          | ✅     |
| APP-FORMS-476                       | `pickerLabel` renames the picker's button, and a `$t:` key there is read in the page language                                                                                                                                                                                                                                                  | ✅     |
| APP-FORMS-477                       | `capture: environment` sets the camera hint on the field's file input and a field without it carries none; `sovrium validate` refuses `capture` on a field that takes no file and on a page `file-upload` component, pointing at the attachment field of a form                                                                                | ✅     |
| APP-FORMS-604                       | A page drawing two forms that name a field alike repeats no element id: each form's control ids are scoped by its name (`form-<formName>-field-body`), and a page drawing one form keeps its plain `field-…` ids                                                                                                                               | ✅     |
| APP-FORMS-605                       | On a page drawing two forms, every label, help text, legend, option and file status points at its own form's control: a label focuses its own input, a picked file is named on its own form's status line, and each form posts its fields under their own names                                                                                | ✅     |
| APP-FORMS-606                       | When one form is drawn twice on a page, the field errors each copy shows carry ids of their own, and each copy's control is described by its own error                                                                                                                                                                                         | ✅     |
| APP-FORMS-607                       | With JavaScript off, a file picked through an attachment field's picker button and posted by the browser itself is stored on the record, its name, type and size intact                                                                                                                                                                        | ✅     |
| APP-FORMS-608                       | With JavaScript off, a file picked through an attachment field's drop zone and posted by the browser itself is stored on the record, its name, type and size intact                                                                                                                                                                            | ✅     |
| APP-FORMS-638                       | A file is admitted as a PDF by its content, not its name: an archive renamed .pdf is refused naming the field, and a real PDF is stored as one                                                                                                                                                                                                 | ✅     |
| APP-FORMS-639                       | A text file is admitted under its own text claim: a YAML file under a question naming .yaml, and a CSV that Windows declares as Excel under a question naming only that declaration, are both filed                                                                                                                                            | ⏳     |
| APP-FORMS-641                       | A file a member sends through a hosted form to a private bucket is stored with its key, and every reader the row rule admits reads it with a signed link that opens it, while a reader outside the rule still gets 404 on the record                                                                                                           | ✅     |
| APP-FORMS-647                       | A file posted past the field's `maxFileSize` is refused with 413 while it is still arriving, without the server waiting for the rest of it, and nothing is stored                                                                                                                                                                              | ✅     |
| APP-FORMS-648                       | A submission with a file answered `504` keeps nothing once the answer is sent: no request, no stored file, no submission entry, and the same submission sent again is kept exactly once                                                                                                                                                        | ✅     |
| APP-FORMS-649                       | A file sent to a form counts the bytes other uploads still arriving have spooled: one that would take storage past `STORAGE_MAX_TOTAL_SIZE` with them is refused with `507` while it arrives, and nothing is stored                                                                                                                            | ✅     |
| APP-FORMS-FILE-UPLOADS-REGRESSION-5 | An inspector sends a JPEG on a field that names `image/jpg`, and a PNG is still turned away                                                                                                                                                                                                                                                    | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/index.ts` — extends `FormFieldSchema` with `accept`, `maxFileSize`, `maxFiles`, `dropZone` for attachment kinds (parity with `FormFieldConfigSchema`)
- **Schema**: `src/domain/models/app/forms/form-field-props.ts` — `FormRecordAudioSchema` (`recordAudio.maxDurationSeconds`), spread into the standalone and table-bound field kinds
- **Schema**: `src/domain/models/app/buckets/` — bucket lookup for default and per-field overrides
- **Schema**: `src/domain/models/app/pages/components/component-types/data/form/schema.ts` — existing `FormFieldConfigSchema` whose attachment props are reused
- **Related**: [fields.md](./fields.md) — base field shape that attachment kinds extend
- **Related**: [submission-storage.md](./submission-storage.md) — file metadata appears in `data` jsonb of the ledger row
- **Related**: [../buckets/](../buckets/) — bucket configuration
- **Related**: [../pages/data-components/data-form.md](../pages/data-components/data-form.md) — the page form's edit-form uploads
- **Related**: [../automations/triggers/form.md](../automations/triggers/form.md) — trigger data context for attachment fields
- **Related**: [../ai/speech-to-text.md](../ai/speech-to-text.md) — the speech endpoint a transcription step uses
- **Server enforcement**: `src/presentation/api/forms/file-upload-handler.ts` (type, size and uploader on the submission road), sharing the bucket rules in `src/application/use-cases/buckets/upload-policy.ts`; decision: [DEC-294](../../decisions.md)
- **Test fixture**: `specs/fixtures/audio/reunion-lundi.wav` — fed to Chromium's fake microphone by `playwright.config.ts`
